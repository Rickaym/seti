import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { sql } from '../db.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { modHost } from './bundled.js'

const CANARY = 'Canary quarterly 7f3e9a'

interface Presence {
  now: { id: string; title: string } | null
}

const app = createApp()
const { send, sendOk } = userApi(app)
const written: string[] = []

const day = () => {
  const from = Date.now() - 12 * 3_600_000
  return `from=${new Date(from).toISOString()}&to=${new Date(from + 24 * 3_600_000).toISOString()}`
}

/** Keeps every line Seti writes to its output, so a test can look for the canary in it. */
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

beforeAll(() => {
  process.env.SETI_RICH_STATUS_DEMO = '1'
  process.env.SETI_RICH_STATUS_DEMO_TITLE = CANARY
  captureOutput()
})

afterAll(async () => {
  vi.restoreAllMocks()
  await send('PATCH', '/mods/rich-status', { enabled: false, settings: { demo: false } })
  modHost.stopAll()
})

describe('the Rich status mod', () => {
  it('is off and the user alone turns it on', async () => {
    const refused = await send('PATCH', '/mods/rich-status', { enabled: true }, EA_AUTH)
    expect(refused.status).toBe(403)
    await sendOk('PATCH', '/mods/rich-status', { enabled: true, settings: { demo: true } })
  })

  it("answers the user's day to the user, and refuses the EA every route", async () => {
    const presence = await sendOk<Presence>('GET', `/mods/rich-status/presence?${day()}`)
    expect(presence.now?.title).toBe(CANARY)
    for (const [method, path, body] of [
      ['GET', `/mods/rich-status/presence?${day()}`, undefined],
      ['GET', '/mods/rich-status/sources', undefined],
      ['POST', '/mods/rich-status/left', { id: presence.now?.id }],
    ] as const) {
      const answer = await send(method, path, body, EA_AUTH)
      expect(answer.status, `${method} ${path}`).toBe(403)
      expect(JSON.stringify(answer.data)).not.toContain(CANARY)
    }
    expect(await sendOk('POST', '/mods/rich-status/left', { id: presence.now?.id })).toEqual({ ok: true })
  })

  it('writes an event title to no log line, audit event, mod storage or EA context', async () => {
    expect(written.join('\n')).not.toContain(CANARY)
    const audits = await sql<{ text: string }[]>`SELECT summary || ' ' || detail AS text FROM audit_event`
    expect(audits.some((row) => row.text.includes('Hid a meeting in progress'))).toBe(true)
    expect(audits.filter((row) => row.text.includes(CANARY))).toEqual([])
    const stored = await sql<{ text: string }[]>`
      SELECT key || ' ' || value::text AS text FROM mod_data WHERE mod_id = 'rich-status'`
    expect(stored.map((row) => row.text)).toEqual([expect.stringMatching(/^left \[\{"hash": "[0-9a-f]{64}"/)])
    const logs = await sql<{ line: string }[]>`SELECT line FROM mod_log`
    expect(logs.filter((row) => row.line.includes(CANARY))).toEqual([])
    const context = await send('GET', '/ea/context', undefined, EA_AUTH)
    expect(context.status).toBe(200)
    expect(JSON.stringify(context.data)).not.toContain(CANARY)
  })
})
