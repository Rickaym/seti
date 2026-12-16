import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from '../access.js'
import { createApp } from '../app.js'
import { systemAppend } from '../context-plan.js'
import { sql, tasks } from '../db.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { fromDevice, pairedDevice } from '../test-device.js'
import { serveOriginFrom, startFakeMcp } from '../test-mcp-http.js'
import { changeMod } from './actions.js'
import { modHost } from './bundled.js'
import { signIn } from './test-mcp-reads.js'

const WISPR_URL = 'https://wisprmcp.test/connect/mcp'

vi.mock(import('../mcp-connector-list.js'), async (original) => ({
  ...(await original()),
  connectorUrl: (name: string) => (name === 'wispr-flow' ? new URL('https://wisprmcp.test/connect/mcp') : null),
}))

const DEMO_TITLE = 'Platform weekly'
const WISPR_CANARY = 'Canary standup 2c8d41'
const PERSON = 'Quill Zebedee'
const SELF = 'Canary Self 9a17'
const MIN = 60_000

interface Presence {
  now: { id: string; title: string; initials: string[]; join: string | null } | null
  agenda: { title: string }[]
  sources: { id: string; state: string; error?: string | null }[]
}

const app = createApp()
const api = userApi(app)
const { send, sendOk, sendRaw } = api
const written: string[] = []
let wispr: Awaited<ReturnType<typeof startFakeMcp>>
let wisprDown = false

const day = () => {
  const from = Date.now() - 12 * 3_600_000
  return `from=${new Date(from).toISOString()}&to=${new Date(from + 24 * 3_600_000).toISOString()}`
}

const meeting = () => ({
  calendar_id: 'wf-1',
  title: WISPR_CANARY,
  start: new Date(Date.now() - 5 * MIN).toISOString(),
  end: new Date(Date.now() + 25 * MIN).toISOString(),
  conference_url: 'https://meet.google.com/wfx-abcd-efg',
  attendees: [
    { name: PERSON, email: 'qz@example.org' },
    { name: SELF, email: 'me@example.org', self: true, response: 'accepted' },
  ],
  attendee_count: 3,
})

/** Keeps every line Seti writes to its output, so a test can look for the canaries in it. */
function captureOutput(): void {
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk: string | Uint8Array) => {
      written.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
      return true
    })
  }
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...values: unknown[]) => {
      written.push(values.map(String).join(' '))
    })
  }
}

/** The meetings Wispr Flow lists, or a failure that names a canary while it is down. */
const upcoming = () =>
  wisprDown
    ? { error: { code: -32000, message: `${WISPR_CANARY} is down` } }
    : { result: { content: [{ type: 'text', text: JSON.stringify({ meetings: [meeting()] }) }] } }

/** Moves Seti's clock `minutes` past the real one, so a read goes stale or expires. */
const later = (minutes: number) => {
  const real = Date.now()
  return vi.spyOn(Date, 'now').mockReturnValue(real + minutes * MIN)
}

beforeAll(async () => {
  wispr = await startFakeMcp([
    {
      name: 'search_calendar_events',
      annotations: { readOnlyHint: false },
      answer: () => ({ result: { content: [], structuredContent: { events: [meeting()] } } }),
    },
    {
      name: 'list_upcoming_meetings',
      annotations: { readOnlyHint: true, destructiveHint: false },
      answer: upcoming,
    },
  ])
  serveOriginFrom(new URL(WISPR_URL).origin, () => wispr.url)
  signIn('wispr-flow', WISPR_URL)
  captureOutput()
})

afterAll(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete process.env.SETI_RICH_STATUS_DEMO
  await send('PATCH', '/mods/rich-status', { enabled: false, settings: { wispr: false } })
  modHost.stopAll()
  await wispr.close()
})

const AGENT = { id: 'agent-rich', title: 'Builder', seti_control: 'full' as const }
const SELF_AGENT = { id: 'agent-rich-self', title: 'Helper', seti_control: 'self' as const }
const OTHER_MOD = { id: 'weather', grants: ['net.fetch'] as const }
const NO_AUTH = {}

interface Detail {
  settings: { key: string }[]
}

describe('the Rich status mod', () => {
  it('is off, and only the user turns it or its sources on', async () => {
    expect((await send('PATCH', '/mods/rich-status', { enabled: true }, EA_AUTH)).status).toBe(403)
    await expect(asAgent(AGENT, async () => changeMod('rich-status', { enabled: true }))).rejects.toThrow(
      /Only the user changes/,
    )
    await sendOk('PATCH', '/mods/rich-status', { enabled: true })
    const source = { settings: { wispr: true } }
    expect((await send('PATCH', '/mods/rich-status', source, EA_AUTH)).status).toBe(403)
    await expect(asAgent(AGENT, async () => changeMod('rich-status', source))).rejects.toThrow(/Only the user/)
    expect((await send('PATCH', '/mods/rich-status', { settings: { demo: true } })).status).toBe(400)
    const detail = await sendOk<Detail>('GET', '/mods/rich-status')
    expect(detail.settings.map((setting) => setting.key)).toEqual(['card', 'wispr', 'spotify'])
    await sendOk('PATCH', '/mods/rich-status', { settings: { wispr: true } })
  })

  it('reads Wispr Flow through a read-only tool only, and shows initials, never names', async () => {
    const presence = await sendOk<Presence>('GET', `/mods/rich-status/presence?${day()}`)
    expect(presence.now).toMatchObject({ title: WISPR_CANARY, initials: ['QZ', 'CA'], response: 'accepted' })
    expect(presence.sources).toEqual([expect.objectContaining({ id: 'wispr', state: 'ok', demo: false })])
    expect(JSON.stringify(presence)).not.toContain(PERSON)
    const run = wispr.calls.filter((call) => call.method === 'tools/call').map((call) => call.tool)
    expect(run).toEqual(['list_upcoming_meetings'])
  })

  it("answers the user's day to the user alone: the EA, agents, mods and devices get 403", async () => {
    const presence = await sendOk<Presence>('GET', `/mods/rich-status/presence?${day()}`)
    const phone = await pairedDevice(api)
    for (const [method, path, body] of [
      ['GET', `/mods/rich-status/presence?${day()}`, undefined],
      ['GET', '/mods/rich-status/sources', undefined],
      ['POST', '/mods/rich-status/left', { id: presence.now?.id }],
    ] as const) {
      const ea = await send(method, path, body, EA_AUTH)
      expect(ea.status, `EA ${method} ${path}`).toBe(403)
      const agent = await asAgent(AGENT, async () => sendRaw(method, path, body, NO_AUTH))
      expect(agent.status, `agent ${method} ${path}`).toBe(403)
      const self = await asAgent(SELF_AGENT, async () => sendRaw(method, path, body, NO_AUTH))
      expect(self.status, `self-level agent ${method} ${path}`).toBe(403)
      const mod = await asMod(OTHER_MOD, async () => sendRaw(method, path, body, NO_AUTH))
      expect(mod.status, `mod ${method} ${path}`).toBe(403)
      const device = await fromDevice(api, phone, { method, path, body })
      expect(device.status, `device ${method} ${path}`).toBe(403)
      const answers = await Promise.all([agent, self, mod, device].map(async (res) => res.text()))
      expect(JSON.stringify(ea.data) + answers.join('')).not.toMatch(/Canary/)
    }
    expect(await sendOk('POST', '/mods/rich-status/left', { id: presence.now?.id })).toEqual({ ok: true })
  })

  it('picks which attendee is you for the user alone, keeping only a hash of the pick', async () => {
    const listed = await sendOk<{ candidates: { id: string; name: string }[] }>('GET', '/mods/rich-status/self')
    const self = listed.candidates.find((one) => one.name === SELF)
    expect(self?.id).toMatch(/^[0-9a-f]{64}$/)
    for (const [method, body] of [
      ['GET', undefined],
      ['POST', { id: self?.id }],
    ] as const) {
      expect((await send(method, '/mods/rich-status/self', body, EA_AUTH)).status).toBe(403)
      const agent = await asAgent(AGENT, async () => sendRaw(method, '/mods/rich-status/self', body, NO_AUTH))
      expect(agent.status).toBe(403)
    }
    expect(await sendOk('POST', '/mods/rich-status/self', { id: self?.id })).toMatchObject({ picked: self?.id })
    const presence = await sendOk<Presence>('GET', `/mods/rich-status/presence?${day()}`)
    expect(presence.agenda).toEqual([expect.objectContaining({ title: WISPR_CANARY, response: 'accepted' })])
  })

  it('keeps the last meetings, marked stale, while Wispr Flow fails, and lets them go after 15 minutes', async () => {
    wisprDown = true
    const agenda = async () => {
      const presence = await sendOk<Presence>('GET', `/mods/rich-status/presence?${day()}`)
      return { titles: presence.agenda.map((item) => item.title), sources: presence.sources }
    }
    let clock = later(4)
    try {
      const stale = await agenda()
      expect(stale.titles).toEqual([WISPR_CANARY])
      expect(stale.sources).toMatchObject([
        { state: 'stale', error: 'Wispr Flow could not be read; Seti tries again in a few minutes' },
      ])
      clock.mockRestore()
      clock = later(20)
      const expired = await agenda()
      expect(expired.titles).toEqual([])
      expect(expired.sources).toEqual([expect.objectContaining({ state: 'stale' })])
      expect(JSON.stringify(expired.sources)).not.toMatch(/Canary/)
    } finally {
      clock.mockRestore()
      wisprDown = false
    }
  })

  it('shows a made-up day in place of Wispr Flow under the demo switch, never beside it', async () => {
    process.env.SETI_RICH_STATUS_DEMO = '1'
    const calls = wispr.calls.length
    const presence = await sendOk<Presence>('GET', `/mods/rich-status/presence?${day()}`)
    expect(presence.now?.title).toBe(DEMO_TITLE)
    expect(presence.sources).toEqual([expect.objectContaining({ id: 'wispr', state: 'ok', demo: true })])
    expect(JSON.stringify(presence)).not.toMatch(/Canary/)
    expect(wispr.calls).toHaveLength(calls)
  })

  it('writes no event title or name to a log line, audit event, mod storage or EA context', async () => {
    const canaries = [DEMO_TITLE, WISPR_CANARY, PERSON, SELF]
    const leaks = (text: string) => canaries.filter((canary) => text.includes(canary))
    expect(leaks(written.join('\n'))).toEqual([])
    const audits = await sql<{ text: string }[]>`SELECT summary || ' ' || detail AS text FROM audit_event`
    expect(audits.some((row) => row.text.includes('Hid a meeting in progress'))).toBe(true)
    expect(audits.flatMap((row) => leaks(row.text))).toEqual([])
    const stored = await sql<{ text: string }[]>`
      SELECT key || ' ' || value::text AS text FROM mod_data WHERE mod_id = 'rich-status'`
    expect(stored.map((row) => row.text).sort((a, b) => a.localeCompare(b))).toEqual([
      expect.stringMatching(/^left \[\{"hash": "[0-9a-f]{64}"/),
      expect.stringMatching(/^self \{"hash": "[0-9a-f]{64}"\}$/),
    ])
    const logs = await sql<{ line: string }[]>`SELECT line FROM mod_log WHERE mod_id = 'rich-status'`
    expect(logs.map((row) => row.line)).toContainEqual(
      expect.stringMatching(/^Read list_upcoming_meetings on wispr-flow: ok/),
    )
    expect(logs.some((row) => /^Read list_upcoming_meetings on wispr-flow: (?!ok )/.test(row.line))).toBe(true)
    expect(logs.flatMap((row) => leaks(row.line))).toEqual([])
    const context = await send('GET', '/ea/context', undefined, EA_AUTH)
    expect(context.status).toBe(200)
    expect(leaks(JSON.stringify(context.data))).toEqual([])
    await tasks.insert({
      id: 'agent-day',
      title: 'Builder',
      repo_id: null,
      cwd: '/tmp',
      worktree: false,
      sandbox: true,
      pr_urls: [],
    })
    expect(leaks(await systemAppend('agent-day'))).toEqual([])
  })
})
