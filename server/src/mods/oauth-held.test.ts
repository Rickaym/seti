import { modManifest } from '@seti/shared'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { asMod } from '../access.js'
import { createApp } from '../app.js'
import { sql } from '../db.js'
import { HttpError } from '../http.js'
import { modLogs } from '../store/mod-logic.js'
import { userApi } from '../test-api.js'
import { serverApi } from './api.js'
import { TEST_MODS } from './bundled.js'
import { ProviderAnswered } from './oauth-answer.js'
import { sweepOauthSignIns } from './oauth-flow.js'
import { oauthStore } from './oauth-store.js'
import { CLIENT_ID, TUNES, tunes } from './test-oauth.js'

vi.mock(import('../rate-limit.js'), async (original) => {
  const actual = await original()
  return { ...actual, rateLimiter: () => ({ full: () => false, take: () => true }) }
})
vi.mock(import('./mcp-tools.js'), async (original) => {
  const actual = await original()
  return { ...actual, MCP_READ_LIMITS: { ...actual.MCP_READ_LIMITS, timeoutMs: 1000 } }
})
vi.mock(import('node:https'), async () => (await import('./test-oauth.js')).httpsModule() as never)
vi.mock(import('node:dns/promises'), async () => (await import('./test-oauth.js')).dnsModule() as never)

const app = createApp()
const { sendOk, sendRaw } = userApi(app)
const BASE = '/mod-oauth/sample/tunes'
const KEY = { mod: 'sample', provider: 'tunes' }
const HOUR = 3_600_000

const reader = () =>
  serverApi({
    manifest: modManifest.parse(TEST_MODS[0]?.manifest),
    grants: ['oauth.read'],
    track: (dispose) => dispose,
  }).oauth

async function signIn(): Promise<void> {
  const { authorization_url } = await sendOk<{ authorization_url: string }>('POST', `${BASE}/sign-in`, {})
  const { code, state } = tunes.approve(authorization_url)
  expect((await sendRaw('GET', `/mod-oauth/callback?code=${code}&state=${state}`)).status).toBe(303)
}

const refusal = async (read: Promise<unknown>) =>
  read.then(
    () => null,
    (e: unknown) => (e instanceof HttpError ? { status: e.status, message: e.message } : { status: 0, message: '' }),
  )

/** Runs `fn` with Seti's clock moved `ms` on, so the held access token has expired. */
async function after<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const real = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(real + ms)
  try {
    return await fn()
  } finally {
    clock.mockRestore()
  }
}

beforeAll(async () => {
  await sendOk('PATCH', '/mods/sample', { enabled: true })
  await sendOk('PUT', `${BASE}/client`, { client_id: CLIENT_ID })
  await signIn()
})

describe('the tokens Seti holds for a mod', () => {
  it('keeps a refresh token the provider repeats on renewal, through two expiries', async () => {
    tunes.keepRefresh = true
    try {
      const refresh = tunes.refresh
      expect((await after(2 * HOUR, async () => reader().read('tunes', '/v1/now'))).status).toBe(200)
      expect((await after(4 * HOUR, async () => reader().read('tunes', '/v1/now'))).status).toBe(200)
      expect(tunes.refresh).toBe(refresh)
      expect((await oauthStore.tokens(KEY))?.refresh).toBe(refresh)
    } finally {
      tunes.keepRefresh = false
    }
  })

  it('renews once for reads that find the token expired at the same moment', async () => {
    const before = tunes.refreshes
    const reads = await after(6 * HOUR, async () =>
      Promise.all([1, 2, 3].map(async () => reader().read('tunes', '/v1/now'))),
    )
    expect(reads.map((read) => read.status)).toEqual([200, 200, 200])
    expect(tunes.refreshes).toBe(before + 1)
  })

  it('does not bring tokens back when the sign-in ends during a renewal', async () => {
    tunes.delays.set(TUNES.tokenHost, 300)
    try {
      const read = after(8 * HOUR, async () => refusal(reader().read('tunes', '/v1/now')))
      await new Promise((resolve) => setTimeout(resolve, 100))
      await oauthStore.removeTokens(KEY)
      expect(await read).toEqual({ status: 409, message: 'Your sign-in to Tunes has lapsed; sign in again' })
      expect(await oauthStore.tokens(KEY)).toBeNull()
    } finally {
      tunes.delays.clear()
    }
    await signIn()
  })

  it('revokes the sign-in at the provider on Disconnect', async () => {
    const refresh = tunes.refresh
    await sendOk('DELETE', `${BASE}/sign-in`)
    expect(tunes.revoked).toEqual([refresh])
    expect(await oauthStore.tokens(KEY)).toBeNull()
    const audit = await sql<{ summary: string }[]>`
      SELECT summary FROM audit_event WHERE kind = 'mod.oauth_signin_removed' ORDER BY id DESC LIMIT 1`
    expect(audit[0]?.summary).toBe('Signed the sample mod out of Tunes and revoked it at Tunes')
    await signIn()
  })

  it('gives a read one deadline, renewal included', async () => {
    tunes.delays.set(TUNES.apiHost, 1500)
    try {
      const started = Date.now()
      expect(await refusal(reader().read('tunes', '/v1/now'))).toEqual({
        status: 504,
        message: 'Tunes did not answer within 1 seconds',
      })
      tunes.delays.set(TUNES.apiHost, 600)
      tunes.delays.set(TUNES.tokenHost, 600)
      expect(await after(10 * HOUR, async () => refusal(reader().read('tunes', '/v1/now')))).toMatchObject({
        status: 504,
      })
      expect(Date.now() - started).toBeLessThan(2800)
    } finally {
      tunes.delays.clear()
    }
  })

  it('refuses an API host that resolves to a private address, before any request', async () => {
    const seen = tunes.seen.length
    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- a private address Seti must refuse
    tunes.addresses.set(TUNES.apiHost, ['10.0.0.5'])
    try {
      expect(await refusal(reader().read('tunes', '/v1/now'))).toEqual({
        status: 502,
        message: 'Seti could not reach Tunes',
      })
      expect(tunes.seen).toHaveLength(seen)
    } finally {
      tunes.addresses.clear()
    }
  })

  it('never reads while the mod answers another mod', async () => {
    const asked = await asMod({ id: 'weather', grants: ['net.fetch'] }, async () =>
      refusal(reader().read('tunes', '/v1/now')),
    )
    expect(asked).toMatchObject({ status: 403 })
  })

  it('stops using a sign-in made under an earlier grant until the user connects again', async () => {
    const held = await oauthStore.tokens(KEY)
    if (held === null) {
      throw new Error('No sign-in held')
    }
    expect(await reader().connected('tunes')).toBe(true)
    await oauthStore.putTokens(KEY, { ...held, grant: 'an-earlier-grant' })
    expect(await refusal(reader().read('tunes', '/v1/now'))).toEqual({
      status: 409,
      message: 'The sample mod now asks for different Tunes access; connect it again to allow it',
    })
    expect(await reader().connected('tunes')).toBe(false)
    const status = await sendOk<{ connected: boolean; grant_changed: boolean; asks: string }>('GET', BASE)
    expect(status).toMatchObject({ connected: false, grant_changed: true })
    expect(status.asks).toContain('only GET https://api.tunes.test/v1/now with types')
    const audit = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_event WHERE kind = 'mod.oauth_grant_changed'`
    expect(audit[0]?.n).toBe(1)
    await signIn()
    expect((await reader().read('tunes', '/v1/now')).status).toBe(200)
  })

  it('logs a line when a read turns out differently, not for every read', async () => {
    const lines = async () => (await modLogs.newest('sample', 200)).filter((entry) => entry.line.startsWith('Read '))
    const before = (await lines()).length
    for (let i = 0; i < 3; i += 1) {
      await reader().read('tunes', '/v1/now')
    }
    expect(await lines()).toHaveLength(before)
    await refusal(reader().read('tunes', '/v1/other'))
    await reader().read('tunes', '/v1/now')
    expect(await lines()).toHaveLength(before + 1)
  })

  it('removes a sign-in held for a provider no mod declares any more', async () => {
    const gone = { mod: 'sample', provider: 'retired' }
    await oauthStore.setClientId(gone, 'retired-client-id-0000')
    await sweepOauthSignIns()
    expect(await oauthStore.held()).toEqual([KEY])
    const audit = await sql<{ summary: string }[]>`
      SELECT summary FROM audit_event WHERE kind = 'mod.oauth_signin_removed' ORDER BY id DESC LIMIT 1`
    expect(audit[0]?.summary).toBe(
      'Removed the retired sign-in Seti held for the sample mod, which no longer declares it',
    )
  })

  it.each<[string, string, string | null]>([
    [
      'an account the app does not list',
      'Check settings on the dashboard, the user may not be registered.',
      'not-registered',
    ],
    ['an account without the paid plan', 'Active premium subscription required for the owner of the app.', 'premium'],
    ['any other refusal', 'Forbidden', null],
  ])('passes a 403 for %s on as its status and a fixed hint, never its text', async (_what, message, hint) => {
    const playing = tunes.playing
    tunes.playing = () => tunes.json(403, { error: { status: 403, message } })
    try {
      const refused = await reader()
        .read('tunes', '/v1/now')
        .catch((e: unknown) => e)
      expect(refused).toBeInstanceOf(ProviderAnswered)
      expect(refused).toMatchObject({ status: 502, answered: 403, hint, message: 'Tunes answered HTTP 403' })
    } finally {
      tunes.playing = playing
    }
  })

  it.each<[string, string, string]>([
    [
      'an account the app does not list',
      'Check settings on the dashboard, the user may not be registered.',
      'not-registered',
    ],
    ['an account without the paid plan', 'Active premium subscription required for the owner of the app.', 'premium'],
  ])('reads the hint of a 403 for %s from a plain text body too', async (_what, body, hint) => {
    const playing = tunes.playing
    tunes.playing = () => ({ status: 403, headers: { 'content-type': 'text/plain' }, body })
    try {
      const refused = await reader()
        .read('tunes', '/v1/now')
        .catch((e: unknown) => e)
      expect(refused).toMatchObject({ status: 502, answered: 403, hint, message: 'Tunes answered HTTP 403' })
    } finally {
      tunes.playing = playing
    }
  })

  it("writes one line to Seti's own log when a read turns out differently, with the status alone", async () => {
    const written = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const playing = tunes.playing
    tunes.playing = () => tunes.json(403, { error: { status: 403, message: 'the user may not be registered' } })
    try {
      await refusal(reader().read('tunes', '/v1/now'))
      await refusal(reader().read('tunes', '/v1/now'))
      const lines = written.mock.calls.map(([chunk]) => String(chunk)).filter((line) => line.includes('/v1/now'))
      expect(lines).toEqual([
        expect.stringMatching(
          /^mods: the sample mod's Read \/v1\/now on tunes: refused with 502 \(answered 403, not-registered\) in \d+ ms\n$/,
        ),
      ])
    } finally {
      tunes.playing = playing
      written.mockRestore()
    }
  })
})
