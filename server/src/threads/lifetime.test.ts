import type { ListedThread } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { asAgent } from '../access.js'
import { sql } from '../db.js'
import { quietSince } from '../dreams/config-stale.js'
import { auditEvents } from '../store/audit.js'
import { dreamTidies } from '../store/dream-tidies.js'
import { taskInputs } from '../store/inputs.js'
import { threadFollows } from '../store/threads.js'
import { EA_AUTH } from '../test-auth.js'
import { followEndsAt } from './expiry.js'
import { THREAD_CAP } from './follow.js'
import { addFollow, setFollowLifetime } from './keep.js'
import { REPLY_SETTLE_MS, expireThreads, routeDueReplies } from './route.js'
import { agentSends, api, data, deliver, message, quietTask, slackWebhook } from './test-slack-kit.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const ROOT = '1700000000.000100'
const START = '2026-01-01T00:00:00.000Z'
const at = (ms: number) => new Date(Date.parse(START) + ms).toISOString()
const settle = async () => routeDueReplies(new Date(Date.now() + REPLY_SETTLE_MS + 1000).toISOString())
const nowTs = (offsetS: number) => `${String(Math.floor(Date.now() / 1000) + offsetS)}.000100`

let channels = 0
const freshChannel = () => `C0LIFE${String(++channels).padStart(4, '0')}`

const listed = async (task: string) => data<ListedThread[]>(await api('GET', `/tasks/${task}/threads`))

describe('follow lifetimes', () => {
  it('ends a Day follow a day after its last message, a Week one a week after, and never a kept one', () => {
    const quiet = { created_at: START, last_activity_at: at(HOUR) }
    expect(followEndsAt({ ...quiet, lifetime: 'day' })).toBe(at(25 * HOUR))
    expect(followEndsAt({ ...quiet, lifetime: 'week' })).toBe(at(7 * DAY + HOUR))
    expect(followEndsAt({ ...quiet, lifetime: 'kept' })).toBeNull()
    const busy = { created_at: START, last_activity_at: at(29 * DAY) }
    expect(followEndsAt({ ...busy, lifetime: 'day' })).toBe(at(7 * DAY))
    expect(followEndsAt({ ...busy, lifetime: 'week' })).toBe(at(30 * DAY))
  })

  it('sweeps each lifetime by its own limits and leaves kept follows running', async () => {
    const [day, week, kept] = [await quietTask(), await quietTask(), await quietTask()]
    for (const task of [day, week, kept]) {
      await agentSends(task, freshChannel(), ROOT)
    }
    const start = Date.now() - HOUR
    const later = (hours: number) => new Date(start + hours * HOUR).toISOString()
    await sql`UPDATE thread_follow SET created_at = ${later(0)}, last_activity_at = ${later(0)}
      WHERE task_id IN ${sql([day, week, kept])}`
    await sql`UPDATE thread_follow SET lifetime = 'week' WHERE task_id = ${week}`
    await sql`UPDATE thread_follow SET lifetime = 'kept' WHERE task_id = ${kept}`

    await expireThreads(later(25))
    expect((await threadFollows.forTask(day))[0]).toMatchObject({ stop_reason: 'quiet' })
    expect((await threadFollows.forTask(week))[0]?.stopped_at).toBeNull()
    await expireThreads(later(7 * 24 + 1))
    expect((await threadFollows.forTask(week))[0]).toMatchObject({ stop_reason: 'quiet' })
    await expireThreads(later(400 * 24))
    expect((await threadFollows.forTask(kept))[0]).toMatchObject({ stopped_at: null, ends_at: null })
    const stops = (await auditEvents.page({ kind: 'task.thread_stopped', limit: 50 })).events
    expect(stops.find((e) => e.subject_id === week)?.summary).toContain('expired 7 days after its last message')
  })

  it("starts the agent's own follows at Day, and leaves changing one to the user", async () => {
    const task = await quietTask()
    await agentSends(task, freshChannel(), ROOT)
    const [follow] = await listed(task)
    expect(follow).toMatchObject({ lifetime: 'day', every: false })
    const agent = { id: task, title: task, seti_control: 'full' as const }
    await expect(asAgent(agent, async () => setFollowLifetime(task, 1, 'kept'))).rejects.toThrow(/Agents cannot/)
    await expect(asAgent(agent, async () => addFollow(task, { place: '#general', lifetime: 'kept' }))).rejects.toThrow(
      /Agents cannot/,
    )
    await data(await api('PUT', `/tasks/${task}/threads/${String(follow?.id)}/lifetime`, { lifetime: 'kept' }, EA_AUTH))
    const changes = (await auditEvents.page({ kind: 'task.thread_followed', limit: 50 })).events
    const mine = changes.filter((e) => e.subject_id === task && e.detail.after !== undefined)
    expect(mine.map((e) => e.detail.after)).toEqual(['kept'])
  })

  it('changes one follow to Kept on its row and starts its clock again when it goes back to Day', async () => {
    const task = await quietTask()
    await agentSends(task, freshChannel(), ROOT)
    const [follow] = await listed(task)
    const id = String(follow?.id)
    const kept = await data<ListedThread>(
      await api('PUT', `/tasks/${task}/threads/${id}/lifetime`, { lifetime: 'kept' }),
    )
    expect(kept).toMatchObject({ lifetime: 'kept', ends_at: null })
    await sql`UPDATE thread_follow SET created_at = '2020-01-01T00:00:00.000Z' WHERE task_id = ${task}`
    const day = await data<ListedThread>(await api('PUT', `/tasks/${task}/threads/${id}/lifetime`, { lifetime: 'day' }))
    expect(Date.parse(day.ends_at ?? '')).toBeGreaterThan(Date.now() + 23 * HOUR)
  })
})

describe('keeping an agent on a channel it never wrote in', () => {
  it('delivers every new message of a kept Slack channel once its webhook reads replies', async () => {
    const webhook = await slackWebhook('Kept channel')
    const task = await quietTask()
    const slack = freshChannel()
    const added = await data<ListedThread>(
      await api('POST', `/tasks/${task}/threads`, { place: `https://acme.slack.com/archives/${slack}` }),
    )
    expect(added).toMatchObject({ lifetime: 'kept', every: true, channel: slack, ends_at: null })
    expect(added.waiting).toBe('Waits for Replies on a Slack webhook')
    await data(await api('PUT', `/channels/${webhook.id}/threads`, { replies: true }))
    expect((await listed(task))[0]?.waiting).toBeNull()

    await deliver(webhook, message({ channel: slack, ts: nowTs(-600), text: 'before the follow' }))
    await deliver(webhook, message({ channel: slack, ts: nowTs(5), text: 'top level' }))
    await deliver(webhook, message({ channel: slack, ts: nowTs(6), thread_ts: nowTs(5), text: 'in a thread' }))
    await settle()
    const bodies = (await taskInputs.pending(task, 10)).map((input) => input.body)
    expect(bodies).toEqual(['top level', 'in a thread'])
    const audit = (await auditEvents.page({ kind: 'task.thread_followed', limit: 50 })).events
    expect(audit.find((e) => e.subject_id === task)).toMatchObject({ actor: 'user' })
  })

  it('reads a thread link, a WhatsApp number and a Gmail thread id, and refuses anything else', async () => {
    const task = await quietTask()
    const add = async (place: string, lifetime = 'kept') => api('POST', `/tasks/${task}/threads`, { place, lifetime })
    const link = `https://acme.slack.com/archives/C0THREAD01/p1700000000000100?thread_ts=1699999999.000200&cid=C0THREAD01`
    expect(await data<ListedThread>(await add(link, 'week'))).toMatchObject({
      service: 'slack',
      thread: '1699999999.000200',
      every: false,
      lifetime: 'week',
    })
    expect(await data<ListedThread>(await add('+90 555 123 4567'))).toMatchObject({
      service: 'whatsapp',
      channel: '905551234567@s.whatsapp.net',
      every: true,
    })
    expect(await data<ListedThread>(await add('18c2f3a4b5c6d7e8'))).toMatchObject({ service: 'gmail', every: false })
    expect((await add('all my mail')).status).toBe(400)
  })

  it('follows a conversation opened from Gmail search without following the search', async () => {
    const task = await quietTask()
    const add = async (place: string) => api('POST', `/tasks/${task}/threads`, { place, lifetime: 'week' })
    const search = 'https://mail.google.com/mail/u/0/#search/problems'
    const link = `${search}/FMfcgzQVwnRqWCGrTzGgJNzkgWHLTdGV`
    expect(await data<ListedThread>(await add(link))).toMatchObject({
      service: 'gmail',
      thread: '18fae27693b40000',
      every: false,
    })
    expect((await add(search)).status).toBe(400)
    expect((await add(link.slice(0, -2))).status).toBe(400)
    expect((await add(link.replace('mail.google.com', 'example.com'))).status).toBe(400)
    expect((await add('https://mail.google.com/mail/u/1/#inbox/18C2F3A4B5C6D7E8')).status).toBe(200)
  })

  it('counts kept follows against the cap and stops automatic ones first', async () => {
    const task = await quietTask()
    for (let n = 0; n < THREAD_CAP; n += 1) {
      await threadFollows.add(
        task,
        {
          service: 'slack',
          space: '',
          container: `C0CAP${String(n).padStart(5, '0')}`,
          thread: 'x',
          since: '0',
          url: null,
          every: true,
        },
        'kept',
        new Date().toISOString(),
      )
    }
    expect((await api('POST', `/tasks/${task}/threads`, { place: 'C0CAPMORE01' })).status).toBe(409)
    await agentSends(task, freshChannel(), ROOT)
    const live = (await threadFollows.forTask(task)).filter((row) => row.stopped_at === null)
    expect(live).toHaveLength(THREAD_CAP)
    expect(live.every((row) => row.lifetime === 'kept')).toBe(true)
  })

  it('stays out of the dream: its unused list holds subscriptions only, so no dream removes a kept follow', async () => {
    const task = await quietTask()
    await data(
      await api('POST', `/tasks/${task}/threads`, { place: `https://acme.slack.com/archives/${freshChannel()}` }),
    )
    expect(await dreamTidies.subscriptionFacts(task, quietSince(Date.now()))).toEqual([])
    await expireThreads(new Date(Date.now() + 400 * DAY).toISOString())
    expect((await listed(task))[0]).toMatchObject({ stopped_at: null, lifetime: 'kept' })
  })
})
