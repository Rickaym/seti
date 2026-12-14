import type { ModMcpApi } from '@seti/mod-api'
import { modManifest, modScoped, type ModCapabilityName } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from '../access.js'
import { webhookSources } from '../channels/sources.js'
import { sql } from '../db.js'
import { HttpError } from '../http.js'
import { modMessagingAdapters } from '../messaging/mod-adapters.js'
import { modLogs } from '../store/mod-logic.js'
import { hostProxies } from '../subdomain-proxy.js'
import { serveOriginFrom, startFakeMcp } from '../test-mcp-http.js'
import { serverApi } from './api.js'
import { CALENDAR_TOOLS, CALENDAR_URL, CANARY, signIn, TOKEN } from './test-mcp-reads.js'

vi.mock(import('../mcp-connector-list.js'), async (original) => {
  const urls: Record<string, string> = {
    'google-calendar': 'https://calendarmcp.test/mcp/v1',
    gmail: 'https://gmailmcp.test/mcp/v1',
    plain: 'http://plainmcp.test/mcp',
  }
  return { ...(await original()), connectorUrl: (name: string) => (name in urls ? new URL(urls[name] ?? '') : null) }
})

vi.mock(import('./mcp-tools.js'), async (original) => {
  const actual = await original()
  return { ...actual, MCP_READ_LIMITS: { ...actual.MCP_READ_LIMITS, timeoutMs: 1000 } }
})

let server: Awaited<ReturnType<typeof startFakeMcp>>
let elsewhere: Awaited<ReturnType<typeof startFakeMcp>>
let fetched: string[] = []

const MOVED = {
  name: 'moved',
  annotations: { readOnlyHint: true },
  answer: () => ({ status: 302, headers: { location: elsewhere.url }, body: '' }),
}

beforeAll(async () => {
  server = await startFakeMcp([...CALENDAR_TOOLS, MOVED])
  elsewhere = await startFakeMcp(CALENDAR_TOOLS)
  fetched = serveOriginFrom(new URL(CALENDAR_URL).origin, () => server.url)
  signIn('google-calendar', CALENDAR_URL)
})

afterAll(async () => {
  vi.unstubAllGlobals()
  await Promise.all([server.close(), elsewhere.close()])
})

const GRANT = { name: 'mcp.read', servers: ['google-calendar', 'gmail', 'notion', 'plain'] }

/** The server API of one test mod, with its own id so the per-mod rate limit stays its own. */
function readerApi(
  id: string,
  capabilities: unknown[] = [GRANT],
  grants: ModCapabilityName[] = ['mcp.read'],
  contributes = {},
) {
  const manifest = modManifest.parse({
    id,
    name: id,
    version: '1.0.0',
    seti: '^1.46',
    description: 'Reads',
    securitySensitive: true,
    capabilities,
    contributes,
  })
  return serverApi({ manifest, grants, track: (dispose) => dispose })
}

const reader = (id: string, capabilities?: unknown[], grants?: ModCapabilityName[]): ModMcpApi =>
  readerApi(id, capabilities, grants).mcp

const DELEGATE = (id: string) => ({
  status: 403,
  message: `The ${id} mod reads through your MCP sign-ins only for you, never for a delegate`,
})

/** The status and words of a refused read; null when the read went through. */
const refusal = async (read: Promise<unknown>) =>
  read.then(
    () => null,
    (e: unknown) =>
      e instanceof HttpError ? { status: e.status, message: e.message } : { status: 0, message: String(e) },
  )

const calledTools = () => server.calls.filter((call) => call.method === 'tools/call').map((call) => call.tool)

describe('a mod reading through an MCP server the user signed in to', () => {
  it("calls a read-only tool with the user's token, and hands the mod only the tool's content", async () => {
    const result = await reader('reader-ok').call('google-calendar', 'list_events', { days: 1 })
    expect(result).toEqual({
      content: [{ type: 'text', text: '1 event' }],
      structuredContent: { events: [{ summary: CANARY }] },
    })
    expect(server.calls.at(-1)).toMatchObject({ method: 'tools/call', tool: 'list_events', auth: `Bearer ${TOKEN}` })
    const [line] = await modLogs.newest('reader-ok', 1)
    expect(line?.line).toMatch(/^Read list_events on google-calendar: ok in \d+ ms$/)
  })

  it('refuses a mod without the grant, and a grant the user did not give', async () => {
    expect(await refusal(reader('reader-none', []).call('google-calendar', 'list_events', {}))).toEqual({
      status: 403,
      message: 'The mod reader-none was not granted mcp.read',
    })
    expect(await refusal(reader('reader-held', [GRANT], []).call('google-calendar', 'list_events', {}))).toEqual({
      status: 403,
      message: 'The mod reader-held was not granted mcp.read',
    })
  })

  it('refuses a server the grant does not name, before reaching it', async () => {
    const before = server.calls.length
    const narrow = reader('reader-narrow', [{ name: 'mcp.read', servers: ['gmail'] }])
    expect(await refusal(narrow.call('google-calendar', 'list_events', {}))).toEqual({
      status: 403,
      message: 'The mod reader-narrow was not granted reads of google-calendar',
    })
    expect(server.calls).toHaveLength(before)
  })

  it('refuses a server the user is not signed in to, and one Seti does not know', async () => {
    const mod = reader('reader-signed-out')
    expect(await refusal(mod.call('gmail', 'search_threads', {}))).toEqual({
      status: 409,
      message: 'You have not signed in to gmail; sign in to it in Seti first',
    })
    expect(await refusal(mod.call('notion', 'search', {}))).toEqual({
      status: 404,
      message: 'Seti knows no MCP server notion',
    })
  })

  it('reads only through a login saved for the connector URL over HTTPS, and asks nothing elsewhere', async () => {
    const mod = reader('reader-urls')
    const before = { fetched: fetched.length, calls: server.calls.length }
    const signedOut = { status: 409, message: 'You have not signed in to google-calendar; sign in to it in Seti first' }
    try {
      for (const saved of ['http://calendarmcp.test/mcp/v1', 'https://calendarmcp.test/other/mcp']) {
        signIn('google-calendar', saved)
        expect(await refusal(mod.call('google-calendar', 'list_events', {}))).toEqual(signedOut)
      }
      signIn('plain', 'http://plainmcp.test/mcp')
      expect(await refusal(mod.call('plain', 'list_events', {}))).toEqual({
        status: 409,
        message: 'Seti reads plain only over HTTPS',
      })
    } finally {
      signIn('google-calendar', CALENDAR_URL)
    }
    expect(fetched).toHaveLength(before.fetched)
    expect(server.calls).toHaveLength(before.calls)
  })

  it('refuses a redirect, and never sends the token where it points', async () => {
    expect(await refusal(reader('reader-moved').call('google-calendar', 'moved', {}))).toEqual({
      status: 502,
      message: 'Seti could not reach google-calendar',
    })
    expect(calledTools()).toContain('moved')
    expect(elsewhere.calls).toEqual([])
  })

  it.each([
    ['not marked read-only', 'create_event', 403, 'google-calendar does not mark create_event read-only'],
    ['marked destructive', 'delete_event', 403, 'google-calendar marks delete_event destructive'],
    ['with no annotations', 'bare_tool', 403, 'google-calendar does not mark bare_tool read-only'],
    ['not listed', 'drop_calendar', 404, 'google-calendar lists no tool drop_calendar'],
  ])('refuses a tool %s, and never calls it', async (_case, tool, status, words) => {
    const refused = await refusal(reader('reader-marks').call('google-calendar', tool, {}))
    expect(refused?.status).toBe(status)
    expect(refused?.message).toContain(words)
    expect(calledTools()).not.toContain(tool)
  })

  it('caps the arguments before sending them, and the answer as it reads it', async () => {
    const mod = reader('reader-sizes')
    const before = calledTools().length
    expect(await refusal(mod.call('google-calendar', 'list_events', { q: 'x'.repeat(17 * 1024) }))).toEqual({
      status: 413,
      message: 'The arguments of an MCP tool are at most 16 KB',
    })
    expect(
      (await refusal(mod.call('google-calendar', 'list_events', [] as unknown as Record<string, unknown>)))?.status,
    ).toBe(400)
    expect(calledTools()).toHaveLength(before)
    expect(await refusal(mod.call('google-calendar', 'get_big', {}))).toEqual({
      status: 413,
      message: 'The answer of google-calendar to get_big is over the mod read limit',
    })
  })

  it('gives up on a server that does not answer in time', async () => {
    const refused = await refusal(reader('reader-slow').call('google-calendar', 'slow', {}))
    expect(refused?.status).toBe(504)
    expect(refused?.message).toMatch(/^google-calendar did not answer within/)
  })

  it('answers no question a server asks before a read', async () => {
    expect(await refusal(reader('reader-ask').call('google-calendar', 'ask', {}))).toEqual({
      status: 403,
      message: 'google-calendar asked a question before ask, which a mod read never answers',
    })
  })

  it("never hands the mod the token, an address or the server's raw words", async () => {
    const mod = reader('reader-leaks')
    const refused = await Promise.all(
      ['leaky', 'rpc_leak', 'http_leak'].map(async (tool) => refusal(mod.call('google-calendar', tool, {}))),
    )
    expect(refused.map((entry) => entry?.status)).toEqual([502, 502, 502])
    for (const entry of refused) {
      expect(entry?.message).not.toContain(TOKEN)
      expect(entry?.message).not.toMatch(/ghp_abcdefghij|ops@example\.org|upstream saw/)
    }
    expect(refused[2]?.message).toBe('google-calendar answered HTTP 500 to http_leak')
    const echoed = await mod.call('google-calendar', 'echo_token', {})
    expect(JSON.stringify(echoed)).not.toContain(TOKEN)
    expect(echoed.structuredContent).toEqual({ seen: '[token]' })
  })

  it('limits how often one mod reads, and leaves other mods their own limit', async () => {
    const busy = reader('reader-busy')
    for (let read = 0; read < 10; read++) {
      await busy.call('google-calendar', 'list_events', {})
    }
    expect((await refusal(busy.call('google-calendar', 'list_events', {})))?.status).toBe(429)
    expect(await refusal(reader('reader-calm').call('google-calendar', 'list_events', {}))).toBeNull()
  })

  it('refuses a read an agent or another mod sets going', async () => {
    const mod = reader('reader-asked')
    const agent = { id: 'agent-1', title: 'Builder', seti_control: 'full' as const }
    const byAgent = await asAgent(agent, async () => refusal(mod.call('google-calendar', 'list_events', {})))
    expect(byAgent).toEqual({
      status: 403,
      message: 'The reader-asked mod reads through your MCP sign-ins only for you, never for a delegate',
    })
    const byMod = await asMod({ id: 'other', grants: ['mcp.read'] }, async () =>
      refusal(mod.call('google-calendar', 'list_events', {})),
    )
    expect(byMod?.status).toBe(403)
  })

  it("refuses a read a webhook, an agent's egress or an agent's send sets going, before reaching it", async () => {
    const contributes = {
      channelSources: [
        {
          id: 'hook',
          kind: 'webhook',
          title: 'Hook',
          description: 'A webhook that reads',
          signature: { header: 'X-Hook-Signature' },
          secret: 'generated',
          setup: 'Point the sender at the URL.',
        },
      ],
      hostProxies: [{ id: 'hosts', title: 'Hosts' }],
      messagingAdapters: [
        {
          id: 'relay',
          label: 'Relay',
          proof: { kind: 'remote', hosts: ['relay.example.com'] },
          tools: { send: ['post'] },
        },
      ],
    }
    const relay = { name: 'messaging.adapter', hosts: ['relay.example.com'] }
    const api = readerApi('reader-outside', [GRANT, relay], ['mcp.read', 'messaging.adapter'], contributes)
    const reads: Promise<unknown>[] = []
    const read = async () => refusal(api.mcp.call('google-calendar', 'list_events', {}))
    const disposers = [
      api.registerWebhookSource('hook', {
        parse: () => {
          reads.push(read())
          return { kind: 'ignore', reason: 'read' }
        },
        sample: () => ({ headers: {}, body: '{}' }),
      }),
      api.registerHostProxy('hosts', async () => {
        reads.push(read())
        return Promise.resolve(null)
      }),
      await api.registerMessagingAdapter('relay', {
        read: async () => {
          reads.push(read())
          return Promise.resolve({ message: 'hi' })
        },
      }),
    ]
    const before = server.calls.length
    try {
      const context = { channelName: 'Hooks', mapping: {} }
      await webhookSources.get(modScoped('reader-outside', 'hook'))?.adapter.parse({}, new Headers(), context)
      await hostProxies.get(modScoped('reader-outside', 'hosts'))?.resolve('web.seti.localhost')
      await modMessagingAdapters.get('mod:reader-outside.relay')?.read({ tool: 'mcp__relay__post', input: {} })
      expect(await Promise.all(reads)).toEqual(Array.from({ length: 3 }, () => DELEGATE('reader-outside')))
    } finally {
      disposers.forEach((dispose) => {
        dispose()
      })
    }
    expect(server.calls).toHaveLength(before)
  })

  it('keeps arguments and answers out of the audit log, the mod log and Seti output', async () => {
    const asked = 'canary-argument-51d0e2'
    const written: string[] = []
    const keep = (chunk: unknown) => {
      written.push(String(chunk))
      return true
    }
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(keep)
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(keep)
    const mod = reader('reader-quiet')
    try {
      const result = await mod.call('google-calendar', 'list_events', { q: asked })
      expect(JSON.stringify(result)).toContain(CANARY)
      await refusal(mod.call('google-calendar', 'leaky', { q: asked }))
    } finally {
      out.mockRestore()
      err.mockRestore()
    }
    const audit = JSON.stringify(await sql`SELECT * FROM audit_event`)
    const logs = JSON.stringify(await sql`SELECT * FROM mod_log`)
    for (const place of [written.join(''), audit, logs]) {
      expect(place).not.toContain(CANARY)
      expect(place).not.toContain(asked)
      expect(place).not.toContain(TOKEN)
    }
    expect((await modLogs.newest('reader-quiet', 2)).map((line) => line.line)).toEqual([
      expect.stringMatching(/^Read leaky on google-calendar: refused with 502 in \d+ ms$/),
      expect.stringMatching(/^Read list_events on google-calendar: ok in \d+ ms$/),
    ])
  })
})
