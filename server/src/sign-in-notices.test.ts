import { generateKeyPairSync } from 'node:crypto'
import type { AuthNotice, NotificationPayload, PairingCode, PasskeyInfo } from '@seti/shared'
import type { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import { asAgent, type AccessVerifier } from './access.js'
import { createApp } from './app.js'
import type { PublicAccess } from './config.js'
import type * as Notifications from './notifications.js'
import { auditEvents } from './store/audit.js'
import { passkeyRows } from './store/auth.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'
import { SoftAuthenticator } from './test-authenticator.js'

const pushes = vi.hoisted(() => [] as { payload: NotificationPayload; urgency: string | undefined }[])

vi.mock('./notifications.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Notifications>()),
  pushToEveryDevice: async (payload: NotificationPayload, urgency?: string) => {
    pushes.push({ payload, urgency })
    return Promise.resolve(1)
  },
}))

vi.mock('./runner.js', () => ({
  runTurn: () => undefined,
  stopTurn: async () => Promise.resolve(),
  endSession: async () => Promise.resolve(),
  isRunning: () => false,
  registerContextProvider: () => undefined,
  registerSessionMcpServers: () => undefined,
  registerTurnPreface: () => undefined,
  onTurnEnd: () => undefined,
  subscribe: () => () => undefined,
}))

const ACCESS: PublicAccess = {
  hostname: 'seti.example.com',
  origin: 'https://seti.example.com',
  cloudflare: { team: 'myteam.cloudflareaccess.com', aud: 'a'.repeat(64), allowed: null },
}
const IDENTITIES: Record<string, string> = { good: 'me@example.com', other: 'stranger@example.com' }
const verify: AccessVerifier = async (token) => {
  const identity = IDENTITIES[token]
  if (identity === undefined) {
    throw new Error('bad token')
  }
  return Promise.resolve(identity)
}
const app = createApp({ access: ACCESS, verify })

const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
const PIXEL =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
const LOCAL = { host: 'localhost', ...USER_AUTH }

let ips = 0
const browser = (agent = MAC, token = 'good') => {
  ips += 1
  return {
    host: ACCESS.hostname,
    'cf-connecting-ip': `203.0.113.${String(ips)}`,
    'cf-access-jwt-assertion': token,
    'user-agent': agent,
  }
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

async function enroll(headers: Headers, key: SoftAuthenticator, name: string) {
  const writes = { ...headers, origin: key.origin }
  const start = await data<Started>(await call(app, 'POST /api/auth/passkeys/options', writes, {}))
  const res = await call(app, 'POST /api/auth/passkeys', writes, {
    ceremony: start.ceremony,
    name,
    response: key.register(start.options.challenge),
  })
  return { passkey: await data<PasskeyInfo>(res), cookie: cookieOf(res) }
}

async function signIn(headers: Headers, key: SoftAuthenticator) {
  const writes = { ...headers, origin: key.origin }
  const start = await data<Started>(await call(app, 'POST /api/auth/signin/options', writes, {}))
  const res = await call(app, 'POST /api/auth/signin', writes, {
    ceremony: start.ceremony,
    response: key.assert(start.options.challenge),
  })
  expect(res.status).toBe(200)
  return cookieOf(res)
}

const noticesOf = async (headers: Headers) => data<AuthNotice[]>(await call(app, 'GET /api/auth/notices', headers))

const about = (notices: readonly AuthNotice[], text: string) => notices.filter((notice) => notice.body.includes(text))

describe('sign-in notices', () => {
  it('announces a new passkey to every other browser and every device, but not to the one that added it', async () => {
    const first = new SoftAuthenticator(ACCESS.origin, ACCESS.hostname)
    const watcher = await enroll(browser(), first, 'Desk')
    const adder = browser(PIXEL)
    const added = await enroll(adder, new SoftAuthenticator(ACCESS.origin, ACCESS.hostname), 'Pocket')
    const seen = about(await noticesOf({ ...browser(), cookie: watcher.cookie }), '"Pocket"')
    expect(seen).toEqual([expect.objectContaining({ kind: 'passkey', title: 'New passkey' })])
    expect(seen[0]?.body).toContain('Chrome on Android')
    expect(about(await noticesOf({ ...adder, cookie: added.cookie }), '"Pocket"')).toEqual([])
    await vi.waitFor(() => {
      expect(pushes.some((push) => push.payload.body.includes('"Pocket"'))).toBe(true)
    })
    const push = pushes.find((each) => each.payload.body.includes('"Pocket"'))
    expect(push).toMatchObject({ urgency: 'high', payload: { kind: 'signin', url: '/#settings/signin' } })
    const audited = await auditEvents.latest('system.passkey_added')
    expect(audited?.detail).toMatchObject({ name: 'Pocket', device: 'Chrome on Android' })
    const row = await passkeyRows.get(added.passkey.id)
    expect(JSON.stringify(audited)).not.toContain(row?.public_key ?? 'missing')
    expect(JSON.stringify(audited)).not.toContain('Pixel 7')
  })

  it('announces a passkey sign-in from a kind of device it never signed in on, once', async () => {
    const key = new SoftAuthenticator(ACCESS.origin, ACCESS.hostname)
    const watcher = await enroll(browser(), key, 'Roaming')
    const phone = browser(PIXEL)
    const fresh = await signIn(phone, key)
    expect(await auditEvents.latest('system.signin')).toMatchObject({
      detail: { device: 'Chrome on Android', first: true },
    })
    const seen = about(await noticesOf({ ...browser(), cookie: watcher.cookie }), '"Roaming"')
    expect(seen.map((notice) => notice.kind)).toEqual(['signin'])
    expect(about(await noticesOf({ ...phone, cookie: fresh }), 'signed in with the passkey "Roaming"')).toEqual([])
    await signIn(browser(PIXEL), key)
    expect(await auditEvents.latest('system.signin')).toMatchObject({ detail: { first: false } })
    expect(about(await noticesOf({ ...browser(), cookie: watcher.cookie }), '"Roaming"')).toHaveLength(1)
  })

  it('announces the first request of an Access identity, once, and audits it', async () => {
    expect((await call(app, 'GET /api/system', browser(MAC, 'other'))).status).toBe(200)
    await vi.waitFor(async () => {
      expect(about(await noticesOf(LOCAL), 'stranger@example.com')).toHaveLength(1)
    })
    expect(await auditEvents.latest('system.access_identity_seen')).toMatchObject({
      detail: { identity: 'stranger@example.com', device: 'Safari on Mac' },
    })
    await call(app, 'GET /api/system', browser(PIXEL, 'other'))
    const seen = about(await noticesOf(LOCAL), 'stranger@example.com')
    expect(seen).toEqual([expect.objectContaining({ kind: 'access', title: 'New Access sign-in' })])
  })

  it('announces a paired device', async () => {
    const { code } = await data<PairingCode>(await call(app, 'POST /api/devices/pairing', LOCAL, {}))
    const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey
    const public_key = key.export({ type: 'spki', format: 'der' }).toString('base64url')
    const body = { code, name: 'Kitchen tablet', platform: 'android', public_key }
    expect((await call(app, 'POST /api/devices/pair', { host: ACCESS.hostname }, body)).status).toBe(200)
    expect(about(await noticesOf(LOCAL), '"Kitchen tablet"')).toEqual([
      expect.objectContaining({
        kind: 'device',
        title: 'New paired device',
        body: '"Kitchen tablet" (Android) was paired as a device',
      }),
    ])
  })
})

describe("sessions and notices stay the user's", () => {
  const ROUTES = [
    'GET /api/auth/notices',
    'GET /api/auth/sessions',
    'DELETE /api/auth/sessions',
    'DELETE /api/auth/sessions/abcdefgh12345678',
  ]

  it('refuses the EA every route', async () => {
    for (const route of ROUTES) {
      const res = await call(app, route, { host: 'localhost', ...EA_AUTH })
      expect(res.status, route).toBe(403)
    }
  })

  it("refuses an agent's seti tools every route", async () => {
    const agent = { id: 'agent-1', title: 'Helper', seti_control: 'full' as const }
    for (const route of ROUTES) {
      const res = await asAgent(agent, async () => call(app, route, { host: 'localhost' }))
      expect(res.status, route).toBe(403)
      expect(((await res.json()) as { error: { detail: string } }).error.detail).toMatch(/^Agents cannot/)
    }
  })
})
