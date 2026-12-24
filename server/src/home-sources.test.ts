import type { HomeSource, HomeSummary } from '@seti/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { asMod } from './access.js'
import { createApp } from './app.js'
import { now, sql } from './db.js'
import { homeSourceList, threadName } from './home-sources.js'
import { SETI_TOOLS } from './seti-tools/catalog.js'
import { callSetiTool } from './seti-tools/server.js'
import { whatsappNames } from './store/whatsapp-names.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'
import { gmailTitles } from './threads/titles.js'

const app = createApp()
const { sendRaw } = userApi(app, { prefix: '/api/home' })
const NOW = Date.now()
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const GROUP = '120363000000000011@g.us'
const MAIL_ONE = '19ae4c0fe2e00011'
const MAIL_TWO = '19ae4c0fe2e00012'
const GENERIC = ['Gmail thread', 'Gmail thread', '#builds thread', 'WhatsApp group', 'WhatsApp chat']
const named = (sources: readonly HomeSource[]) =>
  sources.filter((source) => source.kind === 'thread').map((source) => [source.name, source.title])

async function channel(id: string, name: string, source: 'webhook' | 'poller' | 'reminder'): Promise<void> {
  const preset = source === 'webhook' ? 'generic' : source
  await sql`INSERT INTO channel (id, name, preset, secret, created_at, updated_at, source)
    VALUES (${id}, ${name}, ${preset}, ${'s'.repeat(32)}, ${minutesAgo(900)}, ${minutesAgo(900)}, ${source})`
}

async function subscribe(channelId: string, taskId: string | null): Promise<number> {
  const [row] = await sql<{ id: number }[]>`INSERT INTO channel_subscription (channel_id, target, task_id, created_at)
    VALUES (${channelId}, ${taskId === null ? 'ea' : 'task'}, ${taskId}, ${minutesAgo(900)}) RETURNING id::int AS id`
  return row?.id ?? 0
}

async function delivered(channelId: string, subscription: number, at: string): Promise<void> {
  const [event] = await sql<{ id: number }[]>`INSERT INTO channel_event (channel, dedupe_key, source, severity, title,
      detail, occurred_at, created_at)
    VALUES (${channelId}, ${at + String(subscription)}, 'test', 'info', 'Build done', '', ${at}, ${at})
    RETURNING id::int AS id`
  await sql`INSERT INTO channel_event_delivery (event_id, subscription_id, delivered_at)
    VALUES (${event?.id ?? 0}, ${subscription}, ${at})`
}

async function follow(taskId: string, service: string, container: string, thread: string): Promise<number> {
  const at = minutesAgo(600)
  const [row] = await sql<{ id: number }[]>`INSERT INTO thread_follow (task_id, service, space, container, thread,
      since, last_sent_at, last_activity_at, created_at)
    VALUES (${taskId}, ${service}, '', ${container}, ${thread}, '1', ${at}, ${at}, ${at}) RETURNING id::int AS id`
  return row?.id ?? 0
}

async function reply(followId: number, message: string, at: string, outcome: string): Promise<void> {
  await sql`INSERT INTO thread_reply (follow_id, message, author, bot, text, bytes, received_at, routed_at, outcome)
    VALUES (${followId}, ${message}, 'U0PERSON01', false, '', 0, ${at}, ${at}, ${outcome})`
}

beforeAll(async () => {
  await sql`INSERT INTO task (id, title, cwd, status, input_mode, created_at, updated_at) VALUES
    ('src-a', 'A', '/tmp', 'idle', 'wake', ${minutesAgo(900)}, ${minutesAgo(1)}),
    ('src-b', 'B', '/tmp', 'idle', 'wake', ${minutesAgo(900)}, ${minutesAgo(1)})`
  await channel('hook-builds', 'Builds', 'webhook')
  await channel('poll-feed', 'Feed', 'poller')
  await channel('ea-only', 'Inbox only', 'reminder')
  const buildsA = await subscribe('hook-builds', 'src-a')
  const buildsB = await subscribe('hook-builds', 'src-b')
  await subscribe('poll-feed', 'src-b')
  await subscribe('ea-only', null)
  await delivered('hook-builds', buildsA, minutesAgo(2))
  await delivered('hook-builds', buildsB, minutesAgo(90))
  await delivered('hook-builds', buildsB, minutesAgo(60 * 30))
  await sql`INSERT INTO slack_name (id, kind, name, source, learned_at)
    VALUES ('C0BUILDS01', 'channel', 'builds', 'test', ${minutesAgo(900)})`
  const slack = await follow('src-a', 'slack', 'C0BUILDS01', '1700000000.000100')
  await follow('src-b', 'slack', 'C0BUILDS01', '1700000000.000100')
  await reply(slack, 'm1', minutesAgo(30), 'delivered')
  await reply(slack, 'm2', minutesAgo(10), 'ignored')
  await follow('src-b', 'whatsapp', '4900000000@s.whatsapp.net', '4900000000@s.whatsapp.net')
  await follow('src-a', 'whatsapp', GROUP, GROUP)
  await follow('src-a', 'gmail', MAIL_ONE, MAIL_ONE)
  await follow('src-b', 'gmail', MAIL_TWO, MAIL_TWO)
  await whatsappNames.learn(
    [
      { jid: GROUP, group: true, name: 'Book club', chatted: true },
      { jid: '4900000000@s.whatsapp.net', group: false, name: 'Dana', chatted: true },
    ],
    'test',
    now(),
  )
  await gmailTitles.remember(MAIL_ONE, 'Re: Quarterly plan')
  await gmailTitles.remember(MAIL_TWO, 'Quarterly plan')
  await sql`UPDATE task SET seti_level = 'full' WHERE id = 'src-a'`
  await sql`INSERT INTO task_desk (task_id, definition, revision, updated_by, updated_at, enabled)
    VALUES ('src-b', '{}'::jsonb, 1, 'user', ${minutesAgo(900)}, true)`
  await sql`INSERT INTO desk_submission (task_id, person, action, submitted, state, created_at)
    VALUES ('src-b', 'someone', 'ask', '{}'::jsonb, 'answered', ${minutesAgo(1)})`
})

describe('homeSourceList', () => {
  it('lists each channel agents subscribe to with whom it wakes, live where it fired in 5 minutes', async () => {
    const sources = await homeSourceList(NOW)
    expect(sources.find((source) => source.id === 'channel:hook-builds')).toEqual({
      id: 'channel:hook-builds',
      kind: 'webhook',
      service: null,
      name: 'Builds',
      title: null,
      channel_id: 'hook-builds',
      wakes: [
        { task_id: 'src-a', live: true },
        { task_id: 'src-b', live: false },
      ],
      last_fired_at: minutesAgo(2),
      fired_24h: 2,
    })
    expect(sources.find((source) => source.id === 'channel:poll-feed')).toMatchObject({
      kind: 'poller',
      wakes: [{ task_id: 'src-b', live: false }],
      last_fired_at: null,
      fired_24h: 0,
    })
    expect(sources.some((source) => source.channel_id === 'ea-only')).toBe(false)
  })

  it('folds one thread followed by two agents into one source, counting replies that reached them', async () => {
    const threads = (await homeSourceList(NOW)).filter((source) => source.kind === 'thread')
    expect(threads.map((source) => source.name)).toEqual(GENERIC)
    const slack = threads.find((source) => source.service === 'slack')
    expect(slack?.wakes.map((wake) => wake.task_id)).toEqual(['src-a', 'src-b'])
    expect(slack).toMatchObject({ last_fired_at: minutesAgo(30), fired_24h: 1 })
    expect(JSON.stringify(threads)).not.toContain('4900000000')
  })

  it('lists a desk that is on, live while someone just sent through it', async () => {
    const desk = (await homeSourceList(NOW)).find((source) => source.kind === 'desk')
    expect(desk).toMatchObject({ id: 'desk:src-b', wakes: [{ task_id: 'src-b', live: true }], fired_24h: 1 })
  })

  it('reaches the Home page through GET /api/home', async () => {
    const { data } = (await (await sendRaw('GET', '?zone=UTC')).json()) as { data: HomeSummary }
    expect(data.sources.map((source) => source.kind)).toEqual([
      'webhook',
      'poller',
      ...GENERIC.map(() => 'thread'),
      'desk',
    ])
  })
})

describe('thread titles on Home (THR-17)', () => {
  it("names Gmail threads and WhatsApp groups for the user's own read, never a direct chat", async () => {
    const { data } = (await (await sendRaw('GET', '?zone=UTC')).json()) as { data: HomeSummary }
    expect(named(data.sources)).toEqual([
      ['Gmail thread', 'Quarterly plan'],
      ['Gmail thread', 'Quarterly plan'],
      ['#builds thread', null],
      ['WhatsApp group', 'Book club'],
      ['WhatsApp chat', null],
    ])
    const mail = data.sources.filter((source) => source.service === 'gmail').map((source) => source.id)
    expect(new Set(mail).size).toBe(2)
    expect(JSON.stringify(data.sources)).not.toContain('Dana')
  })

  it('keeps the generic names for the EA, an agent, a mod and a read outside any request', async () => {
    const generic = GENERIC.map((name) => [name, null])
    const ea = (await (await sendRaw('GET', '?zone=UTC', undefined, EA_AUTH)).json()) as { data: HomeSummary }
    expect(named(ea.data.sources)).toEqual(generic)
    expect(named(await homeSourceList(NOW))).toEqual(generic)
    expect(named(await asMod({ id: 'some-mod', grants: [] }, async () => homeSourceList(NOW)))).toEqual(generic)
    const tool = SETI_TOOLS.find((entry) => entry.name === 'seti_overview') ?? expect.fail('No seti_overview')
    const result = await callSetiTool(tool, 'src-a', { metrics: true })
    const text = result.content.map((block) => block.text).join('')
    expect(result.isError).not.toBe(true)
    expect(named((JSON.parse(text) as HomeSummary).sources)).toEqual(generic)
    for (const name of ['Quarterly plan', 'Book club', 'Dana']) {
      expect(JSON.stringify(ea.data)).not.toContain(name)
      expect(text).not.toContain(name)
    }
  })
})

describe('threadName', () => {
  const place = { service: 'slack', container: 'C0X', thread: 'C0X', channel_name: null }
  it('names the place without a person in it', () => {
    expect(threadName(place)).toBe('Slack channel')
    expect(threadName({ ...place, channel_name: 'ops', thread: '1.2' })).toBe('#ops thread')
    expect(threadName({ ...place, service: 'whatsapp', container: '1@g.us' })).toBe('WhatsApp group')
    expect(threadName({ ...place, service: 'gmail' })).toBe('Gmail thread')
  })
})
