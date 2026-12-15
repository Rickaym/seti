import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asAgent, asMod } from '../access.js'
import { createApp } from '../app.js'
import { modHost } from '../mods/bundled.js'
import { CLIENT_ID } from '../mods/test-oauth.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { fromDevice, pairedDevice } from '../test-device.js'

const app = createApp()
const api = userApi(app)
const { send, sendOk, sendRaw } = api
const BASE = '/mod-oauth/sample/tunes'
const NO_AUTH = {}

beforeAll(async () => {
  await sendOk('PATCH', '/mods/sample', { enabled: true })
  await sendOk('PUT', `${BASE}/client`, { client_id: CLIENT_ID })
})

afterAll(async () => {
  modHost.stopAll()
  await sendOk('PUT', `${BASE}/client`, { client_id: null })
})

const ROUTES = [
  ['GET', BASE, undefined],
  ['PUT', `${BASE}/client`, { client_id: 'someone-elses-client-id' }],
  ['POST', `${BASE}/sign-in`, {}],
  ['DELETE', `${BASE}/sign-in`, undefined],
  ['GET', '/mod-oauth/callback?code=c&state=s', undefined],
] as const

describe("a mod's sign-in routes", () => {
  it('refuse the EA, agents at any level, mods and paired devices', async () => {
    const phone = await pairedDevice(api)
    const full = { id: 'agent-oauth-full', title: 'Builder', seti_control: 'full' as const }
    const self = { id: 'agent-oauth-self', title: 'Helper', seti_control: 'self' as const }
    const mod = { id: 'weather', grants: ['net.fetch'] as const }
    for (const [method, path, body] of ROUTES) {
      const answers = [
        await sendRaw(method, path, body, EA_AUTH),
        await asAgent(full, async () => sendRaw(method, path, body, NO_AUTH)),
        await asAgent(self, async () => sendRaw(method, path, body, NO_AUTH)),
        await asMod(mod, async () => sendRaw(method, path, body, NO_AUTH)),
        await fromDevice(api, phone, { method, path, body }),
      ]
      expect(
        answers.map((answer) => answer.status),
        `${method} ${path}`,
      ).toEqual([403, 403, 403, 403, 403])
    }
    expect(await sendOk('GET', BASE)).toMatchObject({ client_id_set: true, connected: false })
  })

  it("keep a mod sign-in's state apart from MCP sign-ins, and finish nothing without a credential", async () => {
    const { authorization_url } = await sendOk<{ authorization_url: string }>('POST', `${BASE}/sign-in`, {})
    const state = new URL(authorization_url).searchParams.get('state') ?? ''
    const shown = async (res: Response) =>
      (await sendRaw('GET', (res.headers.get('location') ?? '').replace(/^\/api/, ''))).text()
    const atMcp = await sendRaw('GET', `/mcp/auth/callback?code=c&state=${state}`)
    expect(await shown(atMcp)).toContain('not one Seti is waiting for')
    const bare = await app.request(`/api/mod-oauth/callback?code=c&state=${state}`, { headers: { host: 'localhost' } })
    expect(bare.status).not.toBe(303)
    expect(await bare.text()).not.toContain('Signed in')
    const atMod = await sendRaw('GET', `/mod-oauth/callback?code=c&state=${state}`)
    expect(atMod.status).toBe(303)
    expect(await shown(atMod)).not.toContain('not one Seti is waiting for')
  })

  it('answer 404 for a mod or provider no grant declares', async () => {
    expect((await send('GET', '/mod-oauth/sample/other')).status).toBe(404)
    expect((await send('GET', '/mod-oauth/weather/tunes')).status).toBe(404)
    expect((await send('PUT', '/mod-oauth/sample/Tunes/client', { client_id: CLIENT_ID })).status).toBe(400)
  })

  it('refuse a sign-in for a mod the user has not turned on', async () => {
    await sendOk('PATCH', '/mods/sample', { enabled: false })
    try {
      expect(await send('POST', `${BASE}/sign-in`, {})).toMatchObject({
        status: 409,
        error: 'Turn the sample mod on before signing in to Tunes',
      })
    } finally {
      await sendOk('PATCH', '/mods/sample', { enabled: true })
    }
  })
})
