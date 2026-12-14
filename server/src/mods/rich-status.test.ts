import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { asAgent } from '../access.js'
import { createApp } from '../app.js'
import { sql } from '../db.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { serveOriginFrom, startFakeMcp } from '../test-mcp-http.js'
import { changeMod } from './actions.js'
import { modHost } from './bundled.js'
import { signIn } from './test-mcp-reads.js'

const WISPR_URL = 'https://wisprmcp.test/connect/mcp'

vi.mock(import('../mcp-connector-list.js'), async (original) => ({
  ...(await original()),
  connectorUrl: (name: string) => (name === 'wispr-flow' ? new URL('https://wisprmcp.test/connect/mcp') : null),
}))

const DEMO_CANARY = 'Canary quarterly 7f3e9a'
const WISPR_CANARY = 'Canary standup 2c8d41'
const PERSON = 'Quill Zebedee'
const MIN = 60_000

interface Presence {
  now: { id: string; title: string; initials: string[]; join: string | null } | null
  sources: { id: string; state: string }[]
}

const app = createApp()
const { send, sendOk, sendRaw } = userApi(app)
const written: string[] = []
let wispr: Awaited<ReturnType<typeof startFakeMcp>>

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
  attendees: [{ name: PERSON, email: 'qz@example.org' }],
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

beforeAll(async () => {
  process.env.SETI_RICH_STATUS_DEMO = '1'
  process.env.SETI_RICH_STATUS_DEMO_TITLE = DEMO_CANARY
  wispr = await startFakeMcp([
    {
      name: 'search_calendar_events',
      annotations: { readOnlyHint: false },
      answer: () => ({ result: { content: [], structuredContent: { events: [meeting()] } } }),
    },
    {
      name: 'list_upcoming_meetings',
      annotations: { readOnlyHint: true, destructiveHint: false },
      answer: () => ({ result: { content: [{ type: 'text', text: JSON.stringify({ meetings: [meeting()] }) }] } }),
    },
  ])
  serveOriginFrom(new URL(WISPR_URL).origin, () => wispr.url)
  signIn('wispr-flow', WISPR_URL)
  captureOutput()
})

afterAll(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await send('PATCH', '/mods/rich-status', { enabled: false, settings: { demo: false, wispr: false } })
  modHost.stopAll()
  await wispr.close()
})

const AGENT = { id: 'agent-rich', title: 'Builder', seti_control: 'full' as const }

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
    await sendOk('PATCH', '/mods/rich-status', { settings: { wispr: true, demo: true } })
  })

  it('reads Wispr Flow through a read-only tool only, and shows initials, never names', async () => {
    const presence = await sendOk<Presence>('GET', `/mods/rich-status/presence?${day()}`)
    expect(presence.now).toMatchObject({ title: WISPR_CANARY, initials: ['QZ'] })
    expect(presence.sources).toEqual([
      expect.objectContaining({ id: 'wispr', state: 'ok' }),
      expect.objectContaining({ id: 'demo', state: 'ok' }),
    ])
    expect(JSON.stringify(presence)).not.toContain(PERSON)
    const run = wispr.calls.filter((call) => call.method === 'tools/call').map((call) => call.tool)
    expect(run).toEqual(['list_upcoming_meetings'])
  })

  it("answers the user's day to the user alone: the EA and agents get 403 from every route", async () => {
    const presence = await sendOk<Presence>('GET', `/mods/rich-status/presence?${day()}`)
    for (const [method, path, body] of [
      ['GET', `/mods/rich-status/presence?${day()}`, undefined],
      ['GET', '/mods/rich-status/sources', undefined],
      ['POST', '/mods/rich-status/left', { id: presence.now?.id }],
    ] as const) {
      const ea = await send(method, path, body, EA_AUTH)
      expect(ea.status, `EA ${method} ${path}`).toBe(403)
      const agent = await asAgent(AGENT, async () => sendRaw(method, path, body, {}))
      expect(agent.status, `agent ${method} ${path}`).toBe(403)
      expect(JSON.stringify(ea.data) + (await agent.text())).not.toMatch(/Canary/)
    }
    expect(await sendOk('POST', '/mods/rich-status/left', { id: presence.now?.id })).toEqual({ ok: true })
  })

  it('writes no event title or name to a log line, audit event, mod storage or EA context', async () => {
    const canaries = [DEMO_CANARY, WISPR_CANARY, PERSON]
    const leaks = (text: string) => canaries.filter((canary) => text.includes(canary))
    expect(leaks(written.join('\n'))).toEqual([])
    const audits = await sql<{ text: string }[]>`SELECT summary || ' ' || detail AS text FROM audit_event`
    expect(audits.some((row) => row.text.includes('Hid a meeting in progress'))).toBe(true)
    expect(audits.flatMap((row) => leaks(row.text))).toEqual([])
    const stored = await sql<{ text: string }[]>`
      SELECT key || ' ' || value::text AS text FROM mod_data WHERE mod_id = 'rich-status'`
    expect(stored.map((row) => row.text)).toEqual([expect.stringMatching(/^left \[\{"hash": "[0-9a-f]{64}"/)])
    const logs = await sql<{ line: string }[]>`SELECT line FROM mod_log WHERE mod_id = 'rich-status'`
    expect(logs.map((row) => row.line)).toContainEqual(
      expect.stringMatching(/^Read list_upcoming_meetings on wispr-flow: ok/),
    )
    expect(logs.flatMap((row) => leaks(row.line))).toEqual([])
    const context = await send('GET', '/ea/context', undefined, EA_AUTH)
    expect(context.status).toBe(200)
    expect(leaks(JSON.stringify(context.data))).toEqual([])
  })
})
