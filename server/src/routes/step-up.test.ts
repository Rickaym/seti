import { STEP_UP_REFUSAL, type NotificationStatus, type PasskeyInfo } from '@seti/shared'
import type { Hono } from 'hono'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { asAgent, type AccessVerifier } from '../access.js'
import { createApp } from '../app.js'
import type { PublicAccess } from '../config.js'
import { browser as pushBrowser, subscription, type Browser } from '../fake-push.js'
import { modHost } from '../mods/bundled.js'
import { LOCAL_STEP_UP_REFUSAL } from '../mods/consent-guard.js'
import { storeEnforced } from '../seti-auth.js'
import { auditEvents } from '../store/audit.js'
import { pushDevices } from '../store/notifications.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'
import { SoftAuthenticator } from '../test-authenticator.js'

const ACCESS: PublicAccess = {
  hostname: 'seti.example.com',
  origin: 'https://seti.example.com',
  cloudflare: { team: 'myteam.cloudflareaccess.com', aud: 'a'.repeat(64), allowed: null },
}
const verify: AccessVerifier = async (token) =>
  token === 'good' ? Promise.resolve('me@example.com') : Promise.reject(new Error('bad token'))
const app = createApp({ access: ACCESS, verify })

let ips = 0
const browser = () => {
  ips += 1
  return { host: ACCESS.hostname, origin: ACCESS.origin, 'cf-connecting-ip': `203.0.113.${String(ips)}` }
}

type Headers = Record<string, string>

async function call(target: Hono, route: string, headers: Headers, body?: unknown) {
  const [method = 'GET', path = '/'] = route.split(' ')
  return target.request(path, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? ''

interface Started {
  ceremony: string
  options: { challenge: string }
}

/** A browser signed in with a fresh passkey, through Access, as the user enrolls one. */
async function signedIn(key: SoftAuthenticator): Promise<Headers> {
  const headers = { ...browser(), 'cf-access-jwt-assertion': 'good' }
  const start = await data<Started>(await call(app, 'POST /api/auth/passkeys/options', headers, {}))
  const res = await call(app, 'POST /api/auth/passkeys', headers, {
    ceremony: start.ceremony,
    name: 'Phone',
    response: key.register(start.options.challenge),
  })
  await data<PasskeyInfo>(res)
  return { ...browser(), cookie: cookieOf(res) }
}

/** Another browser signed in with the same passkey, through the sign-in route. */
async function signedInAgain(key: SoftAuthenticator): Promise<Headers> {
  const headers = { ...browser(), 'cf-access-jwt-assertion': 'good' }
  const start = await data<Started>(await call(app, 'POST /api/auth/signin/options', headers, {}))
  const res = await call(app, 'POST /api/auth/signin', headers, {
    ceremony: start.ceremony,
    response: key.assert(start.options.challenge),
  })
  await data(res)
  return { ...browser(), cookie: cookieOf(res) }
}

async function stepUp(headers: Headers, key: SoftAuthenticator, answerAs: Headers = headers) {
  const start = await data<Started>(await call(app, 'POST /api/auth/step-up/options', headers, {}))
  return call(app, 'POST /api/auth/step-up', answerAs, {
    ceremony: start.ceremony,
    response: key.assert(start.options.challenge),
  })
}

const INSTALL = { mod_id: 'stepped', hash: 'a'.repeat(64) }
const install = async (headers: Headers) => {
  const res = await call(app, 'POST /api/mod-admin/install', headers, INSTALL)
  return { status: res.status, detail: ((await res.json()) as { error?: { detail: string } }).error?.detail }
}

afterEach(async () => {
  vi.useRealTimers()
  await storeEnforced(false)
})

afterAll(() => {
  modHost.stopAll()
})

describe('passkey step-up for consent to mods', () => {
  it('asks a session for a fresh passkey check while Require passkey is on, for five minutes', async () => {
    const key = new SoftAuthenticator(ACCESS.origin, ACCESS.hostname)
    const session = await signedIn(key)
    expect((await install(session)).detail).toBe('Turn on Developer mode in Settings, Mods')
    await storeEnforced(true)
    expect(await install(session)).toEqual({ status: 403, detail: STEP_UP_REFUSAL })

    await data(await stepUp(session, key))
    await auditEvents.settled()
    expect(await auditEvents.latest('system.stepped_up')).toMatchObject({ actor: 'user', detail: { passkey: 'Phone' } })
    expect((await install(session)).detail).toBe('Turn on Developer mode in Settings, Mods')

    vi.useFakeTimers({ now: Date.now() + 6 * 60_000, toFake: ['Date'] })
    expect(await install(session)).toEqual({ status: 403, detail: STEP_UP_REFUSAL })
  })

  it('lets only the session that asked finish a check', async () => {
    const key = new SoftAuthenticator(ACCESS.origin, ACCESS.hostname)
    const mine = await signedIn(key)
    const other = await signedInAgain(key)
    await storeEnforced(true)
    expect((await stepUp(mine, key, other)).status).toBe(403)
    expect(await install(other)).toEqual({ status: 403, detail: STEP_UP_REFUSAL })
  })

  it('needs a passkey session to step up at all', async () => {
    const res = await call(
      app,
      'POST /api/auth/step-up/options',
      { ...browser(), 'cf-access-jwt-assertion': 'good' },
      {},
    )
    expect(res.status).toBe(400)
  })
})

describe('passkey step-up for pairing, push devices and passkey names', () => {
  const LOCAL = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' }
  const detail = async (res: Response) => ((await res.json()) as { error?: { detail: string } }).error?.detail
  const pushInput = (b: Browser, label: string) => ({ subscription: subscription(b), label })
  const passkeyOf = async (headers: Headers) =>
    (await data<PasskeyInfo[]>(await call(app, 'GET /api/auth/passkeys', headers))).at(-1)?.id ?? ''

  it('asks a session for a fresh check while Require passkey is on, and nobody while off', async () => {
    const key = new SoftAuthenticator(ACCESS.origin, ACCESS.hostname)
    const owner = await signedIn(key)
    const thief = await signedInAgain(key)
    const rename = `PATCH /api/auth/passkeys/${await passkeyOf(owner)}`
    const [ownerPhone, thiefPhone] = [pushBrowser(), pushBrowser()]
    const ownerPath = `/api/notifications/devices/${ownerPhone.id}`
    expect((await call(app, `PUT ${ownerPath}`, owner, pushInput(ownerPhone, 'Owner phone'))).status).toBe(200)
    await storeEnforced(true)

    expect(await detail(await call(app, 'POST /api/devices/pairing', thief, {}))).toBe(STEP_UP_REFUSAL)
    expect(await detail(await call(app, rename, thief, { name: 'Mine now' }))).toBe(STEP_UP_REFUSAL)
    expect(await detail(await call(app, `DELETE ${ownerPath}`, thief))).toBe(STEP_UP_REFUSAL)
    const repoint = await call(app, `PUT ${ownerPath}`, thief, pushInput(thiefPhone, 'Owner phone'))
    expect(await detail(repoint)).toBe(STEP_UP_REFUSAL)
    const own = `/api/notifications/devices/${thiefPhone.id}`
    expect((await call(app, `PUT ${own}`, thief, pushInput(thiefPhone, 'Thief phone'))).status).toBe(200)
    expect((await call(app, `PUT ${own}`, thief, pushInput(thiefPhone, 'Thief phone'))).status).toBe(200)
    expect((await call(app, `DELETE ${own}`, thief)).status).toBe(204)

    await data(await stepUp(thief, key))
    expect((await call(app, 'POST /api/devices/pairing', thief, {})).status).toBe(200)
    expect((await call(app, rename, thief, { name: 'Phone' })).status).toBe(200)
    expect((await call(app, `DELETE ${ownerPath}`, thief)).status).toBe(204)

    await storeEnforced(false)
    expect((await call(app, 'POST /api/devices/pairing', owner, {})).status).toBe(200)
    expect((await call(app, rename, owner, { name: 'Phone' })).status).toBe(200)
  })

  it('refuses the local token alone and the EA these while Require passkey is on', async () => {
    const key = new SoftAuthenticator(ACCESS.origin, ACCESS.hostname)
    const owner = await signedIn(key)
    const rename = `PATCH /api/auth/passkeys/${await passkeyOf(owner)}`
    const ownerPhone = pushBrowser()
    const ownerPath = `/api/notifications/devices/${ownerPhone.id}`
    expect((await call(app, `PUT ${ownerPath}`, owner, pushInput(ownerPhone, 'Owner phone'))).status).toBe(200)
    await storeEnforced(true)
    for (const caller of [
      { ...LOCAL, ...USER_AUTH },
      { ...LOCAL, ...EA_AUTH },
    ]) {
      expect((await call(app, 'POST /api/devices/pairing', caller, {})).status).toBe(403)
      expect((await call(app, rename, caller, { name: 'Other' })).status).toBe(403)
      expect((await call(app, `DELETE ${ownerPath}`, caller)).status).toBe(403)
    }
    const local = await call(app, 'POST /api/devices/pairing', { ...LOCAL, ...USER_AUTH }, {})
    expect(await detail(local)).toBe(LOCAL_STEP_UP_REFUSAL)
  })
})

describe('push device routes', () => {
  const LOCAL = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' }
  const AGENT = { id: 'agent-1', title: 'Helper', seti_control: 'full' as const }
  const pushInput = (b: Browser, label: string) => ({ subscription: subscription(b), label })
  const labels = async () =>
    (await data<NotificationStatus>(await call(app, 'GET /api/notifications', { ...LOCAL, ...USER_AUTH }))).devices.map(
      (device) => device.label,
    )

  it('refuse the EA and agents every change, a new device id included, with Require passkey off and on', async () => {
    const owner = await signedIn(new SoftAuthenticator(ACCESS.origin, ACCESS.hostname))
    const ownerPhone = pushBrowser()
    const ownerPath = `/api/notifications/devices/${ownerPhone.id}`
    expect((await call(app, `PUT ${ownerPath}`, owner, pushInput(ownerPhone, 'Alarm phone'))).status).toBe(200)
    const planted = pushBrowser()
    const writes: [string, unknown][] = [
      [`PUT ${ownerPath}`, pushInput(planted, 'Alarm phone')],
      [`PUT /api/notifications/devices/${planted.id}`, pushInput(planted, 'Planted phone')],
      [`PUT ${ownerPath}/scope`, { workspace_only: true }],
      [`DELETE ${ownerPath}`, undefined],
    ]
    for (const enforced of [false, true]) {
      await storeEnforced(enforced)
      for (const [route, body] of writes) {
        const ea = await call(app, route, { ...LOCAL, ...EA_AUTH }, body)
        expect(ea.status, `EA ${route} enforced=${String(enforced)}`).toBe(403)
        const agent = await asAgent(AGENT, async () => call(app, route, { host: 'localhost' }, body))
        expect(agent.status, `agent ${route} enforced=${String(enforced)}`).toBe(403)
        expect(((await agent.json()) as { error: { detail: string } }).error.detail).toMatch(/^Agents cannot/)
      }
    }
    expect(await labels()).toContain('Alarm phone')
    expect(await labels()).not.toContain('Planted phone')
  })

  it('writes a row only while the asking session still holds it, when told to', async () => {
    const phone = pushBrowser()
    const target = { device_id: phone.id, ...subscription(phone), label: 'Held phone' }
    expect(await pushDevices.put(target, 'session-a')).toBe(true)
    expect(await pushDevices.put({ ...target, label: 'Taken phone' }, 'session-b', true)).toBe(false)
    expect(await pushDevices.sessionOf(phone.id)).toBe('session-a')
    expect(await pushDevices.remove(phone.id, 'session-b', true)).toBeNull()
    expect(await labels()).toContain('Held phone')
    expect(await pushDevices.put(target, 'session-a', true)).toBe(true)
    expect(await pushDevices.remove(phone.id, 'session-a', true)).toBe('Held phone')
  })
})
