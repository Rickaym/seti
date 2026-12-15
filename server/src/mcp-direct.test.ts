import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpError } from './http.js'
import { DirectUnavailable } from './mcp-direct-oauth.js'
import { createSignInStates } from './mcp-direct-state.js'
import { loginKey } from './mcp-direct-store.js'
import { createDirectSignIn, type DirectDeps, type DirectPlan, type DirectStart } from './mcp-direct.js'

const REDIRECT = 'https://seti.example.com/api/mcp/auth/callback'
const MCP_URL = 'https://mcp.tracker.test/mcp'
const AUTH = 'https://auth.tracker.test'

interface Seen {
  url: string
  body: string
}

interface FakeOptions {
  registration?: 'ok' | 'refuse' | 'none'
}

/** A provider with protected-resource and authorization-server metadata, registration and tokens. */
function fakeProvider(options: FakeOptions = {}) {
  const seen: Seen[] = []
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const respond = (input: string | URL | Request, init?: RequestInit): Response => {
    const url = input instanceof Request ? input.url : input.toString()
    seen.push({ url, body: typeof init?.body === 'string' ? init.body : '' })
    if (url === 'https://mcp.tracker.test/.well-known/oauth-protected-resource/mcp') {
      return json({ resource: MCP_URL, authorization_servers: [AUTH], scopes_supported: ['read', 'write'] })
    }
    if (url === `${AUTH}/.well-known/oauth-authorization-server`) {
      const registration = options.registration === 'none' ? {} : { registration_endpoint: `${AUTH}/register` }
      return json({
        issuer: AUTH,
        authorization_endpoint: `${AUTH}/authorize`,
        token_endpoint: `${AUTH}/token`,
        code_challenge_methods_supported: ['S256'],
        ...registration,
      })
    }
    if (url === `${AUTH}/register`) {
      return options.registration === 'refuse'
        ? json({ error: 'invalid_redirect_uri' }, 400)
        : json({ client_id: 'registered-client', client_secret: 'registered-secret' }, 201)
    }
    if (url === `${AUTH}/token`) {
      return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, scope: 'read' })
    }
    return json({}, 404)
  }
  const fetcher = async (input: string | URL | Request, init?: RequestInit) => Promise.resolve(respond(input, init))
  return { seen, fetcher }
}

let dir = ''
let credentials = ''

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-direct-'))
  credentials = path.join(dir, '.credentials.json')
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const host = (oauth?: Record<string, string>) => ({
  mcpServers: { tracker: { type: 'http', url: MCP_URL, ...(oauth === undefined ? {} : { oauth }) } },
})

function setup(options: FakeOptions & { oauth?: Record<string, string> } = {}) {
  const provider = fakeProvider(options)
  const deps: DirectDeps = {
    fetcher: provider.fetcher,
    credentials,
    states: createSignInStates<DirectPlan>(),
    hostConfig: () => host(options.oauth),
  }
  return { provider, direct: createDirectSignIn(deps) }
}

const start: DirectStart = {
  name: 'tracker',
  cwd: '/nowhere',
  scope: 'repo:',
  owner: 'session:a',
  returnTo: '/#settings/mcp',
  address: { redirect_uri: REDIRECT, refusal: null },
}

const KEY = loginKey('tracker', {
  type: 'http',
  url: MCP_URL,
  headers: undefined,
  clientId: undefined,
  scope: undefined,
})

const stored = () => JSON.parse(fs.readFileSync(credentials, 'utf8')) as { mcpOAuth: Record<string, unknown> }

describe('a direct sign-in', () => {
  it('keys the sign-in as Claude Code does', () => {
    const hash = createHash('sha256')
      .update(JSON.stringify({ type: 'http', url: MCP_URL, headers: {} }))
      .digest('hex')
      .slice(0, 16)
    expect(KEY).toBe(`tracker|${hash}`)
  })

  it("registers Seti's address and sends the user to the provider with PKCE and a state", async () => {
    const { provider, direct } = setup()
    const started = await direct.start(start)
    expect(started).toMatchObject({ direct: true, callback_expected: true, fallback_reason: null })
    const url = new URL(started.authorization_url)
    expect(url.origin + url.pathname).toBe(`${AUTH}/authorize`)
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'registered-client',
      redirect_uri: REDIRECT,
      code_challenge_method: 'S256',
      resource: MCP_URL,
      scope: 'read write',
    })
    const registration = provider.seen.find((s) => s.url === `${AUTH}/register`)
    expect(JSON.parse(registration?.body ?? '{}')).toMatchObject({ redirect_uris: [REDIRECT] })
  })

  it('trades the code once and stores the sign-in where the CLI and the proxy read it', async () => {
    const marks = { tracker: { timestamp: 1 }, other: { timestamp: 1 } }
    fs.writeFileSync(path.join(dir, 'mcp-needs-auth-cache.json'), JSON.stringify(marks))
    const { provider, direct } = setup()
    const url = new URL((await direct.start(start)).authorization_url)
    const state = url.searchParams.get('state') ?? ''
    const done = await direct.finish({ state, code: 'code-1', error: undefined }, 'session:a')
    expect(done).toMatchObject({ ok: true, message: 'Signed in to tracker; you can return to Seti.' })
    expect(done.pending).toMatchObject({ server: 'tracker', scope: 'repo:', returnTo: '/#settings/mcp' })

    const token = new URLSearchParams(provider.seen.find((s) => s.url === `${AUTH}/token`)?.body)
    expect(token.get('code')).toBe('code-1')
    expect(token.get('redirect_uri')).toBe(REDIRECT)
    const challenge = createHash('sha256')
      .update(token.get('code_verifier') ?? '')
      .digest('base64url')
    expect(challenge).toBe(url.searchParams.get('code_challenge'))

    expect(stored().mcpOAuth[KEY]).toMatchObject({
      serverName: 'tracker',
      serverUrl: MCP_URL,
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      clientId: 'registered-client',
      clientSecret: 'registered-secret',
      redirectUri: REDIRECT,
      discoveryState: { authorizationServerUrl: AUTH },
    })

    const needsAuth = JSON.parse(fs.readFileSync(path.join(dir, 'mcp-needs-auth-cache.json'), 'utf8')) as object
    expect(needsAuth).toEqual({ other: { timestamp: 1 } })

    const again = await direct.finish({ state, code: 'code-1', error: undefined }, 'session:a')
    expect(again).toMatchObject({ ok: false, pending: null })
  })

  it('uses the client it registered before instead of registering again', async () => {
    const { provider, direct } = setup()
    const state = new URL((await direct.start(start)).authorization_url).searchParams.get('state') ?? ''
    await direct.finish({ state, code: 'code-1', error: undefined }, 'session:a')
    await direct.start(start)
    expect(provider.seen.filter((s) => s.url === `${AUTH}/register`)).toHaveLength(1)
  })

  it("uses the server's own client with its stored secret and registers nothing", async () => {
    const oauth = { clientId: 'own-client.apps.example' }
    const ownKey = KEY
    fs.writeFileSync(
      credentials,
      JSON.stringify({ mcpOAuthClientConfig: { [ownKey]: { clientSecret: 'own-secret' } } }),
    )
    const { provider, direct } = setup({ oauth })
    const url = new URL((await direct.start(start)).authorization_url)
    expect(url.searchParams.get('client_id')).toBe('own-client.apps.example')
    expect(provider.seen.some((s) => s.url === `${AUTH}/register`)).toBe(false)
    await direct.finish({ state: url.searchParams.get('state') ?? '', code: 'c', error: undefined }, 'session:a')
    const token = new URLSearchParams(provider.seen.find((s) => s.url === `${AUTH}/token`)?.body)
    expect(token.get('client_secret')).toBe('own-secret')
    const data = JSON.parse(fs.readFileSync(credentials, 'utf8')) as Record<string, Record<string, unknown>>
    expect(data.mcpOAuthClientConfig).toEqual({ [ownKey]: { clientSecret: 'own-secret' } })
    expect(data.mcpOAuth?.[ownKey]).not.toHaveProperty('clientSecret')
  })

  it.each([
    [{ registration: 'refuse' as const }, REDIRECT, /may accept only local ones/],
    [{ registration: 'none' as const }, REDIRECT, /offers no registration for Seti/],
    [{}, null, /Open Seti on https:\/\/seti.example.com/],
  ])('falls back to pasting when %o and the callback is %s', async (options, redirectUri, reason) => {
    const { direct } = setup(options)
    const refusal = redirectUri === null ? 'Open Seti on https://seti.example.com to sign in.' : null
    const failure = await direct
      .start({ ...start, address: { redirect_uri: redirectUri, refusal } })
      .catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(DirectUnavailable)
    expect(String(failure)).toMatch(reason)
  })

  it('uses a loopback name providers refuse for a client it registers, never for your own', async () => {
    const local = 'http://seti.localhost:3006/api/mcp/auth/callback'
    const address = { redirect_uri: local, refusal: 'Open Seti on http://localhost:3006 to sign in.' }
    const registered = await setup().direct.start({ ...start, address })
    expect(new URL(registered.authorization_url).searchParams.get('redirect_uri')).toBe(local)

    const { provider, direct } = setup({ oauth: { clientId: 'own-client.apps.example' } })
    const refused = await direct.start({ ...start, address }).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(HttpError)
    expect(refused).toMatchObject({ status: 409, message: address.refusal })
    expect(provider.seen).toEqual([])
  })

  it('changes nothing for another session, a refusal or a state it never issued', async () => {
    const { provider, direct } = setup()
    const state = new URL((await direct.start(start)).authorization_url).searchParams.get('state') ?? ''
    expect(await direct.finish({ state, code: 'c', error: undefined }, 'session:b')).toMatchObject({ ok: false })
    expect(await direct.finish({ state: 'forged', code: 'c', error: undefined }, 'session:a')).toMatchObject({
      ok: false,
      pending: null,
    })
    const denied = await direct.finish({ state, code: undefined, error: 'access_denied' }, 'session:a')
    expect(denied).toMatchObject({ ok: false, message: 'tracker did not approve the sign-in (access_denied).' })
    expect(provider.seen.some((s) => s.url === `${AUTH}/token`)).toBe(false)
    expect(fs.existsSync(credentials)).toBe(false)
  })
})
