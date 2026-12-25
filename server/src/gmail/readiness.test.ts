import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpLogin, McpTokens } from '../mcp-oauth.js'
import { auditEvents } from '../store/audit.js'
import { checkMailThreading, ensureMailThreading, mailThreading } from './readiness.js'

const TOKEN = ['ya29', 'fake-access-for-readiness-tests-only'].join('.')
const ADDRESS = 'owner@example.com'
const TOKENINFO = 'https://oauth2.googleapis.com/tokeninfo'
const PROFILE = 'https://gmail.googleapis.com/gmail/v1/users/me/profile'

const LOGIN: McpLogin = {
  key: 'gmail|abc',
  name: 'gmail',
  url: new URL('https://gmailmcp.googleapis.com/mcp/v1'),
  accessToken: TOKEN,
  refreshToken: undefined,
  expiresAt: undefined,
  clientId: undefined,
  clientSecret: undefined,
  authorizationServer: undefined,
  metadataUrl: undefined,
}

function tokens(logins: McpLogin[], token: string | null = TOKEN): McpTokens {
  return {
    logins: () => logins,
    tokenFor: async () => Promise.resolve(token),
    state: () => 'ok',
    expiredFor: () => null,
    secretServers: () => new Set(),
  }
}

interface Seen {
  url: string
  init: RequestInit
}

type Answer = { status: number; body: unknown } | 'offline'

/** A fake Google at the server's fetch: tokeninfo and profile answers, and every request seen. */
function google(info: Answer, profile: Answer) {
  const seen: Seen[] = []
  const fetcher = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = input instanceof Request ? input.url : String(input)
    seen.push({ url, init })
    const answer = url === TOKENINFO ? info : profile
    if (answer === 'offline') {
      throw new TypeError('fetch failed')
    }
    return Promise.resolve(Response.json(answer.body, { status: answer.status }))
  }
  return { fetcher, seen }
}

const scopes = (...names: string[]) => ({
  status: 200,
  body: { scope: names.join(' '), email: ADDRESS, azp: 'client', aud: 'client', expires_in: 3000 },
})
const SCOPE = 'https://www.googleapis.com/auth/'
const FULL = scopes('https://mail.google.com/', 'openid', `${SCOPE}userinfo.email`)
const PROFILE_OK = { status: 200, body: { emailAddress: ADDRESS, messagesTotal: 12, historyId: '9' } }
const refusal = (status: number, reason: string) => ({
  status,
  body: { error: { code: status, message: `Refused for ${ADDRESS}`, details: [{ reason }] } },
})

/** Moves the clock past the window in which a check answers again without asking Google. */
const later = () => {
  vi.setSystemTime(Date.now() + 11_000)
}

const checks = async () => (await auditEvents.page({ kind: 'system.mail_readiness_checked', limit: 50 })).events.length

vi.useFakeTimers({ toFake: ['Date'] })
beforeEach(later)
afterAll(() => {
  vi.useRealTimers()
})

describe('checkMailThreading', () => {
  it('reads as not checked until the user asks', () => {
    expect(mailThreading()).toEqual({ state: 'not_checked', detail: null })
  })

  it('checks once on its own for an allowed reply when nothing was checked since the start', async () => {
    const fake = google(FULL, PROFILE_OK)
    const [first, second] = await Promise.all([
      ensureMailThreading(tokens([LOGIN]), fake.fetcher),
      ensureMailThreading(tokens([LOGIN]), fake.fetcher),
    ])
    expect(first.state).toBe('ready')
    expect(second).toEqual(first)
    later()
    expect((await ensureMailThreading(tokens([LOGIN]), fake.fetcher)).state).toBe('ready')
    expect(fake.seen.map((one) => one.url)).toEqual([TOKENINFO, PROFILE])
    expect(await auditEvents.latest('system.mail_readiness_checked')).toMatchObject({ actor: 'system' })
  })

  it('is ready with full mail access and a working profile, keeping only scope names', async () => {
    const fake = google(FULL, PROFILE_OK)
    const result = await checkMailThreading(tokens([LOGIN]), fake.fetcher)
    expect(result).toMatchObject({
      state: 'ready',
      detail: {
        reason: null,
        scopes: ['mail.google.com', 'openid', 'userinfo.email'],
        send: true,
        read: true,
        settings: true,
        profile: '2xx',
      },
    })
    const event = await auditEvents.latest('system.mail_readiness_checked')
    expect(event).toMatchObject({ actor: 'user', subject_id: 'gmail', detail: { ready: true, reason: null } })
    for (const kept of [JSON.stringify(result), JSON.stringify(event), JSON.stringify(mailThreading())]) {
      expect(kept).not.toContain(TOKEN)
      expect(kept).not.toContain(ADDRESS)
    }
  })

  it('sends the token only in the tokeninfo body and the profile header, refusing redirects', async () => {
    const fake = google(FULL, PROFILE_OK)
    await checkMailThreading(tokens([LOGIN]), fake.fetcher)
    expect(fake.seen.map((one) => [one.init.method ?? 'GET', one.url])).toEqual([
      ['POST', TOKENINFO],
      ['GET', PROFILE],
    ])
    const [info, profile] = fake.seen
    expect(info?.init.body).toBe(new URLSearchParams({ access_token: TOKEN }).toString())
    expect(new Headers(info?.init.headers).get('authorization')).toBeNull()
    expect(new Headers(profile?.init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`)
    for (const one of fake.seen) {
      expect(one.url).not.toContain(TOKEN)
      expect(one.init.redirect).toBe('error')
      expect(one.init.signal).toBeInstanceOf(AbortSignal)
    }
  })

  it.each<{ name: string; info: Answer; profile: Answer; reason: string; status: string }>([
    {
      name: 'the Gmail API is off in the project',
      info: FULL,
      profile: refusal(403, 'SERVICE_DISABLED'),
      reason: 'api_disabled',
      status: '4xx',
    },
    {
      name: 'the token lacks a Gmail scope',
      info: scopes(`${SCOPE}gmail.send`),
      profile: refusal(403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'),
      reason: 'scope_missing',
      status: '4xx',
    },
    {
      name: 'the token reads but cannot send',
      info: scopes(`${SCOPE}gmail.readonly`),
      profile: PROFILE_OK,
      reason: 'scope_missing',
      status: '2xx',
    },
    {
      name: 'the token sends but cannot read',
      info: scopes(`${SCOPE}gmail.send`, `${SCOPE}gmail.metadata`),
      profile: PROFILE_OK,
      reason: 'scope_missing',
      status: '2xx',
    },
    {
      name: 'Google refuses the token',
      info: { status: 400, body: { error: 'invalid_token' } },
      profile: refusal(401, 'UNAUTHENTICATED'),
      reason: 'token_refused',
      status: '4xx',
    },
    {
      name: 'an audience-bound token is refused',
      info: FULL,
      profile: refusal(403, 'PERMISSION_DENIED'),
      reason: 'token_refused',
      status: '4xx',
    },
    {
      name: 'the Gmail API fails',
      info: FULL,
      profile: { status: 503, body: {} },
      reason: 'google_error',
      status: '5xx',
    },
  ])('is not ready when $name', async ({ info, profile, reason, status }) => {
    const result = await checkMailThreading(tokens([LOGIN]), google(info, profile).fetcher)
    expect(result).toMatchObject({ state: 'not_ready', detail: { reason, profile: status } })
    expect(JSON.stringify(result)).not.toContain(ADDRESS)
    expect(await auditEvents.latest('system.mail_readiness_checked')).toMatchObject({
      detail: { ready: false, reason },
    })
  })

  it('says network when Google cannot be reached', async () => {
    const result = await checkMailThreading(tokens([LOGIN]), google('offline', PROFILE_OK).fetcher)
    expect(result.detail).toMatchObject({ reason: 'network', scopes: [], profile: null })
  })

  it('calls nothing without a sign-in or when the sign-in cannot be refreshed', async () => {
    const fake = google(FULL, PROFILE_OK)
    expect((await checkMailThreading(tokens([]), fake.fetcher)).detail?.reason).toBe('no_sign_in')
    later()
    expect((await checkMailThreading(tokens([LOGIN], null), fake.fetcher)).detail?.reason).toBe('token_refused')
    expect(fake.seen).toEqual([])
  })

  it('reports a Google error, not a refused sign-in, when tokeninfo cannot answer the request', async () => {
    for (const info of [
      { status: 400, body: { error: 'invalid_request' } },
      { status: 405, body: {} },
    ]) {
      later()
      const result = await checkMailThreading(tokens([LOGIN]), google(info, PROFILE_OK).fetcher)
      expect(result.detail).toMatchObject({ reason: 'google_error', scopes: [], profile: '2xx' })
    }
  })

  it('reads no more than 64 KiB of an answer', async () => {
    const huge = {
      status: 403,
      body: { pad: 'x'.repeat(70_000), error: { details: [{ reason: 'SERVICE_DISABLED' }] } },
    }
    const result = await checkMailThreading(tokens([LOGIN]), google(FULL, huge).fetcher)
    expect(result.detail?.reason).toBe('token_refused')
  })

  it('shares one check between concurrent asks and answers again within 10 seconds', async () => {
    const fake = google(FULL, PROFILE_OK)
    const before = await checks()
    const [one, two] = await Promise.all([
      checkMailThreading(tokens([LOGIN]), fake.fetcher),
      checkMailThreading(tokens([LOGIN]), fake.fetcher),
    ])
    expect(one).toEqual(two)
    vi.setSystemTime(Date.now() + 9_000)
    expect(await checkMailThreading(tokens([LOGIN]), fake.fetcher)).toEqual(one)
    expect(fake.seen).toHaveLength(2)
    expect(await checks()).toBe(before + 1)
  })

  it('surfaces a fault in Seti as an error that names neither the token nor a body', async () => {
    const broken = (async () => Promise.resolve(null)) as unknown as typeof fetch
    const failed = checkMailThreading(tokens([LOGIN]), broken)
    await expect(failed).rejects.toThrow('The Gmail check failed in Seti (TypeError)')
    await expect(failed).rejects.not.toThrow(TOKEN)
  })
})

describe('ensureMailThreading after a check', () => {
  it('checks again on its own after Google was unreachable, at most every 10 minutes', async () => {
    const offline = google('offline', 'offline')
    expect((await checkMailThreading(tokens([LOGIN]), offline.fetcher)).detail?.reason).toBe('network')
    expect((await ensureMailThreading(tokens([LOGIN]), offline.fetcher)).detail?.reason).toBe('network')
    expect(offline.seen).toHaveLength(1)
    vi.setSystemTime(Date.now() + 10 * 60_000)
    const narrow = google(scopes('openid'), PROFILE_OK)
    expect((await ensureMailThreading(tokens([LOGIN]), narrow.fetcher)).detail?.reason).toBe('scope_missing')
    expect(await auditEvents.latest('system.mail_readiness_checked')).toMatchObject({ actor: 'system' })
    vi.setSystemTime(Date.now() + 60 * 60_000)
    await ensureMailThreading(tokens([LOGIN]), narrow.fetcher)
    expect(narrow.seen).toHaveLength(2)
  })
})
