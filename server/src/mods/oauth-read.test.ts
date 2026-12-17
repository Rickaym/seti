import { modManifest } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { asAgent } from '../access.js'
import { createApp } from '../app.js'
import { sql } from '../db.js'
import { HttpError } from '../http.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { serverApi } from './api.js'
import { modHost, TEST_MODS } from './bundled.js'
import { RetryLater } from './oauth-read.js'
import { CLIENT_ID, heldValues, TRACK_CANARY, TUNES, tunes } from './test-oauth.js'

const limits = vi.hoisted(() => ({ on: false }))

vi.mock(import('../rate-limit.js'), async (original) => {
  const actual = await original()
  return {
    ...actual,
    rateLimiter: (limit: number, windowMs: number) => {
      const real = actual.rateLimiter(limit, windowMs)
      return { full: (key: string) => limits.on && real.full(key), take: (key: string) => !limits.on || real.take(key) }
    },
  }
})
vi.mock(import('node:https'), async () => (await import('./test-oauth.js')).httpsModule() as never)
vi.mock(import('node:dns/promises'), async () => (await import('./test-oauth.js')).dnsModule() as never)

const app = createApp()
const { send, sendOk, sendRaw } = userApi(app)
const BASE = '/mod-oauth/sample/tunes'
const HOUR = 3_600_000
const byName = (a: string, b: string) => a.localeCompare(b)

interface Status {
  client_id_set: boolean
  connected: boolean
  redirect_uri: string | null
}

const sample = () => modManifest.parse(TEST_MODS[0]?.manifest)
const reader = () => serverApi({ manifest: sample(), grants: ['oauth.read'], track: (dispose) => dispose }).oauth

/** Runs the sign-in as the user does: start, approve on the service's page, come back. */
async function signIn(): Promise<Response> {
  const { authorization_url } = await sendOk<{ authorization_url: string }>('POST', `${BASE}/sign-in`, {})
  const { code, state } = tunes.approve(authorization_url)
  return sendRaw('GET', `/mod-oauth/callback?code=${code}&state=${state}`)
}

/** The refusal a read throws, or null when it worked. */
const refusal = async (read: Promise<unknown>) =>
  read.then(
    () => null,
    (e: unknown) => (e instanceof HttpError ? { status: e.status, message: e.message } : { status: 0, message: '' }),
  )

const later = (ms: number) => {
  const real = Date.now()
  return vi.spyOn(Date, 'now').mockReturnValue(real + ms)
}

beforeAll(async () => {
  await sendOk('PATCH', '/mods/sample', { enabled: true })
})

afterAll(async () => {
  modHost.stopAll()
  await sendOk('DELETE', `${BASE}/sign-in`)
  await sendOk('PUT', `${BASE}/client`, { client_id: null })
})

describe('a sign-in Seti holds for a mod', () => {
  it('needs the client ID first, and shows Seti callback for copying', async () => {
    const status = await sendOk<Status>('GET', BASE)
    expect(status).toMatchObject({ client_id_set: false, connected: false })
    expect(status.redirect_uri).toMatch(/^http:\/\/localhost(:\d+)?\/api\/mod-oauth\/callback$/)
    const start = await send('POST', `${BASE}/sign-in`, {})
    expect(start).toMatchObject({ status: 409, error: 'Enter the client ID of your Tunes app first' })
    expect(await sendOk<Status>('PUT', `${BASE}/client`, { client_id: CLIENT_ID })).toMatchObject({
      client_id_set: true,
      connected: false,
    })
  })

  it('trades the code with PKCE and no client secret, and the mod reads without the token', async () => {
    const back = await signIn()
    expect(back.status).toBe(303)
    expect(back.headers.get('location')).toMatch(/^\/\?signed_in=[\w-]{43}$/)
    const exchange = tunes.seen.find((seen) => seen.host === TUNES.tokenHost)
    const form = new URLSearchParams(exchange?.body ?? '')
    expect([...form.keys()].sort(byName)).toEqual(['client_id', 'code', 'code_verifier', 'grant_type', 'redirect_uri'])
    expect(exchange?.headers.authorization).toBeUndefined()
    expect(await sendOk<Status>('GET', BASE)).toMatchObject({ connected: true })
    const answer = await sendOk<{ status: number; body: { item: { name: string } } }>('GET', '/mods/sample/tunes')
    expect(answer).toEqual({ status: 200, body: { is_playing: true, item: { name: TRACK_CANARY } } })
    const get = tunes.seen.at(-1)
    expect(get).toMatchObject({ host: TUNES.apiHost, method: 'GET', path: '/v1/now?types=song' })
    expect(Object.keys(get?.headers ?? {}).sort(byName)).toEqual(['accept', 'authorization', 'host', 'user-agent'])
  })

  it('goes straight back to the page it started from, whose notice only the user reads, once', async () => {
    const { authorization_url } = await sendOk<{ authorization_url: string }>('POST', `${BASE}/sign-in`, {
      return_to: '/#settings/mods/sample',
    })
    const { code, state } = tunes.approve(authorization_url)
    const back = await sendRaw('GET', `/mod-oauth/callback?code=${code}&state=${state}`)
    expect(back.status).toBe(303)
    expect(back.headers.get('referrer-policy')).toBe('no-referrer')
    const location = back.headers.get('location') ?? ''
    expect(location).toMatch(/^\/\?signed_in=[\w-]{43}#settings\/mods\/sample$/)
    const id = new URL(location, 'http://seti.test').searchParams.get('signed_in') ?? ''
    const result = `/mcp/auth/result/${id}`
    expect((await sendRaw('POST', result, {}, EA_AUTH)).status).toBe(403)
    const done = await sendOk<{ title: string; message: string | null }>('POST', result, {})
    expect(done.title).toBe('Signed in')
    expect(done.message).toMatch(/^The sample mod is signed in to /)
    expect((await send('POST', result, {})).status).toBe(404)
    expect((await send('POST', `/mcp/auth/result/${'a'.repeat(43)}`, {})).status).toBe(404)
    expect((await send('POST', '/mcp/auth/result/not-an-id', {})).status).toBe(400)
  })

  it('takes a state once, from the browser that started it', async () => {
    const { authorization_url } = await sendOk<{ authorization_url: string }>('POST', `${BASE}/sign-in`, {})
    const { code, state } = tunes.approve(authorization_url)
    const forged = await sendRaw('GET', `/mod-oauth/callback?code=${code}&state=forged-state`)
    const shown = await sendRaw('GET', forged.headers.get('location')?.replace(/^\/api/, '') ?? '')
    expect(await shown.text()).toContain('not one Seti is waiting for')
    expect((await sendRaw('GET', `/mod-oauth/callback?code=${code}&state=${state}`)).status).toBe(303)
    const again = await sendRaw('GET', `/mod-oauth/callback?code=${code}&state=${state}`)
    const page = await sendRaw('GET', again.headers.get('location')?.replace(/^\/api/, '') ?? '')
    expect(await page.text()).toContain('not one Seti is waiting for')
  })

  it('renews an expiring token, and once when the API refuses it', async () => {
    const before = tunes.access
    const clock = later(2 * HOUR)
    try {
      expect((await reader().read('tunes', '/v1/now')).status).toBe(200)
    } finally {
      clock.mockRestore()
    }
    expect(tunes.access).not.toBe(before)
    const renewed = tunes.access
    tunes.access = 'revoked-by-the-service'
    expect((await reader().read('tunes', '/v1/now')).status).toBe(200)
    expect(tunes.access).not.toBe(renewed)
  })

  it('keeps the sign-in when a renewal fails for a while, and ends it when the grant is refused', async () => {
    try {
      tunes.access = 'stale-once-more'
      tunes.refuseRefresh = 'invalid_client'
      expect(await refusal(reader().read('tunes', '/v1/now'))).toEqual({
        status: 502,
        message: 'Tunes refused the sign-in (invalid_client)',
      })
      expect(await sendOk<Status>('GET', BASE)).toMatchObject({ connected: true })
      tunes.refuseRefresh = 'invalid_grant'
      const lapsed = await refusal(reader().read('tunes', '/v1/now'))
      expect(lapsed).toEqual({ status: 409, message: 'Your sign-in to Tunes has lapsed; sign in again' })
      expect(await sendOk<Status>('GET', BASE)).toMatchObject({ connected: false, client_id_set: true })
      const audit = await sql<{ summary: string }[]>`
        SELECT summary FROM audit_event WHERE kind = 'mod.oauth_refresh_failed' ORDER BY id`
      expect(audit.map((row) => row.summary)).toEqual([
        'Seti could not renew the Tunes sign-in of the sample mod: Tunes refused the sign-in (invalid_client)',
        'Seti could not renew the Tunes sign-in of the sample mod: Tunes refused the sign-in (invalid_grant); ' +
          'it signed the mod out',
      ])
    } finally {
      tunes.refuseRefresh = null
    }
    expect((await signIn()).status).toBe(303)
  })

  it('reads at most six times a minute through one sign-in', async () => {
    limits.on = true
    try {
      for (let i = 0; i < 6; i += 1) {
        expect((await reader().read('tunes', '/v1/now')).status).toBe(200)
      }
      const limited = await reader()
        .read('tunes', '/v1/now')
        .catch((e: unknown) => e)
      expect(limited).toBeInstanceOf(RetryLater)
      expect((limited as RetryLater).retryAfterSeconds).toBe(60)
    } finally {
      limits.on = false
    }
  })

  it('reads only the paths and query names the grant lists, before any request', async () => {
    const seen = tunes.seen.length
    for (const path of [
      '/v1/other',
      '/v1/now/',
      '/v1/now/../me',
      'https://api.tunes.test/v1/now',
      '//evil.test/v1/now',
    ]) {
      expect(await refusal(reader().read('tunes', path))).toEqual({
        status: 403,
        message: 'The grant does not let the mod read that path of Tunes',
      })
    }
    expect(await refusal(reader().read('tunes', '/v1/now', { limit: '1' }))).toMatchObject({ status: 403 })
    expect(await refusal(reader().read('other', '/v1/now'))).toMatchObject({ status: 403 })
    expect(tunes.seen).toHaveLength(seen)
  })

  it('follows no redirect, and refuses an answer over the limit', async () => {
    const playing = tunes.playing
    try {
      tunes.playing = () => ({ status: 302, headers: { location: 'https://evil.test/v1/now' } })
      expect(await refusal(reader().read('tunes', '/v1/now'))).toEqual({
        status: 502,
        message: 'Tunes answered HTTP 302',
      })
      expect(tunes.seen.some((seen) => seen.host === 'evil.test')).toBe(false)
      tunes.playing = () => ({ status: 200, body: JSON.stringify({ pad: 'x'.repeat(300 * 1024) }) })
      expect(await refusal(reader().read('tunes', '/v1/now'))).toEqual({
        status: 413,
        message: 'The answer of Tunes is over the mod read limit',
      })
      tunes.playing = () => ({ status: 429, headers: { 'retry-after': '42' } })
      const limited = await reader()
        .read('tunes', '/v1/now')
        .catch((e: unknown) => e)
      expect(limited).toBeInstanceOf(RetryLater)
      expect((limited as RetryLater).retryAfterSeconds).toBe(42)
      tunes.playing = () => ({ status: 204 })
      expect(await reader().read('tunes', '/v1/now')).toEqual({ status: 204, body: null })
    } finally {
      tunes.playing = playing
    }
  })

  it('never reads for the EA or an agent, through the mod route or the API', async () => {
    const ea = await send('GET', '/mods/sample/tunes', undefined, EA_AUTH)
    expect(ea).toMatchObject({
      status: 403,
      error: 'The sample mod reads through sign-ins Seti holds only for you, never for a delegate',
    })
    const agent = { id: 'agent-oauth', title: 'Builder', seti_control: 'full' as const }
    const asAgentRead = await asAgent(agent, async () => refusal(reader().read('tunes', '/v1/now')))
    expect(asAgentRead).toMatchObject({ status: 403 })
    const routed = await asAgent(agent, async () => sendRaw('GET', '/mods/sample/tunes', undefined, {}))
    expect(routed.status).toBe(403)
  })

  it('ends the sign-in when the client ID changes, and writes no held value anywhere', async () => {
    await sendOk('PUT', `${BASE}/client`, { client_id: 'another-client-id-0000' })
    expect(await sendOk<Status>('GET', BASE)).toMatchObject({ connected: false, client_id_set: true })
    const values = [...heldValues(), 'another-client-id-0000', TRACK_CANARY]
    const audits = await sql<{ text: string }[]>`
      SELECT kind || ' ' || summary || ' ' || detail::text AS text FROM audit_event WHERE kind LIKE 'mod.oauth_%'`
    expect(audits.map((row) => row.text.split(' ')[0])).toEqual(
      expect.arrayContaining(['mod.oauth_client_changed', 'mod.oauth_signin_started', 'mod.oauth_signin_completed']),
    )
    expect(audits.flatMap((row) => values.filter((value) => row.text.includes(value)))).toEqual([])
    const logs = await sql<{ line: string }[]>`SELECT line FROM mod_log WHERE mod_id = 'sample'`
    expect(logs.map((row) => row.line)).toContainEqual(expect.stringMatching(/^Read \/v1\/now on tunes: ok in/))
    expect(logs.flatMap((row) => values.filter((value) => row.line.includes(value)))).toEqual([])
    const stored = await sql<{ text: string }[]>`SELECT key || ' ' || value::text AS text FROM mod_data`
    expect(stored.flatMap((row) => values.filter((value) => row.text.includes(value)))).toEqual([])
  })
})
