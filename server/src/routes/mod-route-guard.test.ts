import { generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto'
import { manifestProblem, MOD_OPS, modManifest, type DevicePaired, type PairingCode } from '@seti/shared'
import { SignJWT } from 'jose'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from '../access.js'
import { createApp } from '../app.js'
import { HttpError } from '../http.js'
import { BUNDLED_MODS, modHost, TEST_MODS } from '../mods/bundled.js'
import { runModOp } from '../mods/ops/table.js'
import { CALENDAR_TOOLS, CANARY, signIn } from '../mods/test-mcp-reads.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { startFakeMcp } from '../test-mcp-http.js'

const fake = vi.hoisted(() => ({ url: 'http://127.0.0.1:1/mcp/v1' }))

vi.mock(import('../mcp-connector-list.js'), async (original) => ({
  ...(await original()),
  connectorUrl: (name: string) => (name === 'google-calendar' ? new URL(fake.url) : null),
}))

const HOST = 'localhost'
const app = createApp()
const { sendOk, sendRaw } = userApi(app)
let server: Awaited<ReturnType<typeof startFakeMcp>>

beforeAll(async () => {
  server = await startFakeMcp(CALENDAR_TOOLS)
  fake.url = server.url
  signIn('google-calendar', server.url)
  await sendOk('PATCH', '/mods/sample', { enabled: true })
})

afterAll(async () => {
  modHost.stopAll()
  await server.close()
})

/** A request with no credential of its own, so it runs as whoever the test wraps it in. */
const bare = async (method: string, path: string) =>
  app.request(`/api${path}`, {
    method,
    headers: { host: HOST, 'content-type': 'application/json' },
    ...(method === 'GET' ? {} : { body: '{}' }),
  })

const AGENT = { id: 'agent-guard', title: 'Builder', seti_control: 'full' as const }
const asAgentReq = async (method: string, path: string) => asAgent(AGENT, async () => bare(method, path))
const asModReq = async (method: string, path: string) =>
  asMod({ id: 'weather', grants: ['net.fetch'] }, async () => bare(method, path))

const detail = async (res: Response) => ((await res.json()) as { error?: { detail?: string } }).error?.detail

async function pairedDevice(): Promise<{ id: string; key: KeyObject }> {
  const { code } = await sendOk<PairingCode>('POST', '/devices/pairing', {})
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const public_key = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
  const body = JSON.stringify({ code, name: 'Pixel', platform: 'android', public_key })
  const res = await app.request('/api/devices/pair', {
    method: 'POST',
    headers: { host: HOST, 'content-type': 'application/json' },
    body,
  })
  const paired = ((await res.json()) as { data: DevicePaired }).data
  return { id: paired.device_id, key: keys.privateKey }
}

async function fromDevice(phone: { id: string; key: KeyObject }, method: string, path: string) {
  const jws = await new SignJWT({
    htm: method,
    htu: `http://${HOST}${path}`,
    jti: randomBytes(16).toString('base64url'),
  })
    .setProtectedHeader({ alg: 'ES256', typ: 'seti-device+jwt', kid: phone.id })
    .setIssuedAt()
    .sign(phone.key)
  return app.request(path, {
    method,
    headers: { host: HOST, authorization: `SetiDevice ${jws}`, 'content-type': 'application/json' },
    body: '{}',
  })
}

describe("a mod's route marked userOnly", () => {
  it('refuses the EA, agents, mods and paired devices before its handler runs, and serves the user', async () => {
    expect(await sendOk('POST', '/mods/sample/mine', {})).toEqual({ visits: 1 })
    const ea = await sendRaw('POST', '/mods/sample/mine', {}, EA_AUTH)
    expect(ea.status).toBe(403)
    expect(await detail(ea)).toBe('The EA cannot use this route of the sample mod; the user does that in Seti')
    const agent = await asAgentReq('POST', '/mods/sample/mine')
    expect(agent.status).toBe(403)
    expect(await detail(agent)).toBe('Agents cannot use this route of the sample mod; only the user does that, in Seti')
    const mod = await asModReq('POST', '/mods/sample/mine')
    expect(mod.status).toBe(403)
    expect(await detail(mod)).toBe('Mods cannot use this route of the sample mod; only the user does that, in Seti')
    expect((await fromDevice(await pairedDevice(), 'POST', '/api/mods/sample/mine')).status).toBe(403)
    expect(await sendOk('POST', '/mods/sample/mine', {})).toEqual({ visits: 2 })
  })

  it('leaves routes without the flag as they were, for the EA too', async () => {
    expect(await sendOk('GET', '/mods/sample/hello', undefined, EA_AUTH)).toEqual({ text: 'Hello' })
    expect((await asAgentReq('GET', '/mods/sample/hello')).status).toBe(200)
  })
})

describe('a mod reading through your MCP sign-in from its route', () => {
  it('reads for the user, and refuses the EA and agents without reaching the server', async () => {
    const agenda = await sendOk<{ structuredContent: { events: { summary: string }[] } }>('GET', '/mods/sample/agenda')
    expect(agenda.structuredContent.events[0]?.summary).toBe(CANARY)
    const before = server.calls.length
    const ea = await sendRaw('GET', '/mods/sample/agenda', undefined, EA_AUTH)
    expect(ea.status).toBe(403)
    expect(await detail(ea)).toBe('The sample mod reads through your MCP sign-ins only for you, never for a delegate')
    expect((await asAgentReq('GET', '/mods/sample/agenda')).status).toBe(403)
    expect(server.calls).toHaveLength(before)
  })

  it('offers no route, op or tool that passes a tool name through', async () => {
    const mounted = createApp().routes.map((route) => route.path)
    expect(mounted.filter((path) => /^\/api\/mods.*mcp/i.test(path))).toEqual([])
    expect((await sendRaw('POST', '/mods/sample/mcp/call', { tool: 'create_event' })).status).toBe(404)
    await sendOk('GET', '/mods/sample/agenda?tool=create_event&server=gmail')
    expect(server.calls.filter((call) => call.method === 'tools/call').map((call) => call.tool)).not.toContain(
      'create_event',
    )
    expect(Object.keys(MOD_OPS).filter((op) => op.startsWith('mcp'))).toEqual([])
    const manifest = modManifest.parse(TEST_MODS[0]?.manifest)
    const op = await asMod({ id: manifest.id, grants: ['mcp.read'] }, async () =>
      runModOp('mcp.read', { server: 'google-calendar', tool: 'list_events' }, manifest).catch((e: unknown) => e),
    )
    expect(op).toBeInstanceOf(HttpError)
    expect((op as HttpError).message).toBe('mcp.read is not an op a mod can call')
  })

  it('is granted to no bundled mod but the sample, and to no third-party mod at all', () => {
    const readers = [...BUNDLED_MODS, ...TEST_MODS]
      .map((definition) => modManifest.parse(definition.manifest))
      .filter((manifest) => manifest.capabilities.some((capability) => capability.name === 'mcp.read'))
    expect(readers.map((manifest) => manifest.id)).toEqual(['sample'])
    const capabilities = [{ name: 'mcp.read', servers: ['google-calendar'] }]
    const reader = modManifest.parse({
      id: 'cal',
      name: 'Cal',
      version: '1.0.0',
      seti: '^1.45',
      description: 'Cal',
      capabilities,
    })
    expect(manifestProblem(reader, 'bundled')).toBeNull()
    expect(manifestProblem(reader, 'third-party')).toBe('Only mods bundled with Seti may ask for mcp.read')
  })
})
