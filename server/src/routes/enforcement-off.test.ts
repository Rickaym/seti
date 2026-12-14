import { randomUUID } from 'node:crypto'
import { STEP_UP_REFUSAL, type AuthSettings, type PasskeyInfo } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as access from '../access.js'
import type { AccessVerifier } from '../access.js'
import { createApp } from '../app.js'
import type { PublicAccess } from '../config.js'
import { authEnforced, createSetupCode, storeEnforced } from '../seti-auth.js'
import { auditEvents } from '../store/audit.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'
import { SoftAuthenticator } from '../test-authenticator.js'
import { RELAX_REFUSAL } from './auth.js'

const source = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))

vi.mock('../access.js', async (importOriginal) => {
  const real = await importOriginal<typeof access>()
  return { ...real, currentRequestSource: () => source.current ?? real.currentRequestSource() }
})

const ACCESS: PublicAccess = {
  hostname: 'seti.example.com',
  origin: 'https://seti.example.com',
  cloudflare: { team: 'myteam.cloudflareaccess.com', aud: 'a'.repeat(64), allowed: null },
}
const verify: AccessVerifier = async (token) =>
  token === 'good' ? Promise.resolve('me@example.com') : Promise.reject(new Error('bad token'))
const app = createApp({ access: ACCESS, verify })
const LOOPBACK = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' }

let ips = 0
const browser = () => {
  ips += 1
  return { host: ACCESS.hostname, origin: ACCESS.origin, 'cf-connecting-ip': `203.0.113.${String(ips)}` }
}

type Headers = Record<string, string>

async function call(route: string, headers: Headers, body?: unknown) {
  const [method = 'GET', path = '/'] = route.split(' ')
  return app.request(path, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

const detailOf = async (res: Response) => ({
  status: res.status,
  detail: ((await res.json()) as { error?: { detail: string } }).error?.detail,
})

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? ''

interface Started {
  ceremony: string
  options: { challenge: string }
}

/** A browser signed in with a new passkey through Access, as the user first enrolls one. */
async function enrolled(key: SoftAuthenticator): Promise<Headers> {
  const headers = { ...browser(), 'cf-access-jwt-assertion': 'good' }
  const start = await data<Started>(await call('POST /api/auth/passkeys/options', headers, {}))
  const res = await call('POST /api/auth/passkeys', headers, {
    ceremony: start.ceremony,
    name: 'Phone',
    response: key.register(start.options.challenge),
  })
  await data<PasskeyInfo>(res)
  return { ...browser(), cookie: cookieOf(res) }
}

async function stepUp(headers: Headers, key: SoftAuthenticator): Promise<void> {
  const start = await data<Started>(await call('POST /api/auth/step-up/options', headers, {}))
  await data(
    await call('POST /api/auth/step-up', headers, {
      ceremony: start.ceremony,
      response: key.assert(start.options.challenge),
    }),
  )
}

const turnOff = async (headers: Headers) => call('PUT /api/auth/enforcement', headers, { enforced: false })

afterEach(async () => {
  source.current = null
  await storeEnforced(false)
})

describe('turning Require passkey off', () => {
  it('needs a session that just confirmed with a passkey, and is audited with who did it', async () => {
    const key = new SoftAuthenticator(ACCESS.origin, ACCESS.hostname)
    const session = await enrolled(key)
    expect(
      (await data<AuthSettings>(await call('PUT /api/auth/enforcement', session, { enforced: true }))).enforced,
    ).toBe(true)
    expect(await detailOf(await turnOff(session))).toEqual({ status: 403, detail: STEP_UP_REFUSAL })
    expect(await authEnforced()).toBe(true)
    await stepUp(session, key)
    expect((await data<AuthSettings>(await turnOff(session))).enforced).toBe(false)
    await auditEvents.settled()
    expect(await auditEvents.latest('system.auth_enforcement_changed')).toMatchObject({
      actor: 'user',
      detail: { enforced: false, via: 'passkey', passkey: 'Phone' },
    })
  })

  it('refuses the local token, the EA and agents while it is on', async () => {
    await storeEnforced(true)
    expect(await detailOf(await turnOff({ ...LOOPBACK, ...USER_AUTH }))).toEqual({ status: 403, detail: RELAX_REFUSAL })
    expect((await turnOff({ ...LOOPBACK, ...EA_AUTH })).status).toBe(403)
    source.current = { via: 'agent', taskId: randomUUID(), title: 'Helper', scope: 'full', reach: [] }
    expect(await detailOf(await turnOff({ ...LOOPBACK, ...USER_AUTH }))).toEqual({
      status: 403,
      detail: 'Agents cannot change sign-in, passkeys or sessions; only the user does that, in Seti',
    })
    source.current = null
    expect(await authEnforced()).toBe(true)
  })

  it('stays recoverable from the host alone: setup code, enroll, confirm, turn off', async () => {
    await storeEnforced(true)
    const key = new SoftAuthenticator(ACCESS.origin, ACCESS.hostname)
    const client = browser()
    const { code } = await createSetupCode()
    const start = await data<Started>(await call('POST /api/auth/setup/options', client, { code }))
    const res = await call('POST /api/auth/setup', client, {
      ceremony: start.ceremony,
      name: 'Recovery',
      response: key.register(start.options.challenge),
    })
    expect(await data(res)).toMatchObject({ signed_in: true, method: 'passkey' })
    const session = { ...browser(), cookie: cookieOf(res) }
    expect(await detailOf(await turnOff(session))).toEqual({ status: 403, detail: STEP_UP_REFUSAL })
    await stepUp(session, key)
    expect((await data<AuthSettings>(await turnOff(session))).enforced).toBe(false)
  })

  it('turns on as before, with no passkey check', async () => {
    const key = new SoftAuthenticator(ACCESS.origin, ACCESS.hostname)
    const session = await enrolled(key)
    expect(
      (await data<AuthSettings>(await call('PUT /api/auth/enforcement', session, { enforced: true }))).enforced,
    ).toBe(true)
  })
})
