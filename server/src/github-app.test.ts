import { generateKeyPairSync } from 'node:crypto'
import { decodeJwt, decodeProtectedHeader } from 'jose'
import { describe, expect, it } from 'vitest'
import { createGitHubApps, GitHubAppError, parseAppKey, type GitHubAppKey } from './github-app.js'
import { fakeGitHub, TEST_CLIENT_ID, testAppKey, type FakeGitHubOptions } from './test-github-app.js'

const KEY = testAppKey()
const APP: GitHubAppKey = { client_id: TEST_CLIENT_ID, private_key: KEY.privateKey }
const NOW = new Date('2026-12-24T12:00:00Z').getTime()
const INSTALLED = {
  'octo-org': { id: 41, type: 'Organization' },
  octocat: { id: 42, type: 'User' },
} as const

function setup(options: Partial<FakeGitHubOptions> = {}) {
  let clock = NOW
  const github = fakeGitHub({ publicKey: KEY.publicKey, now: () => clock, installed: INSTALLED, ...options })
  const apps = createGitHubApps({ fetch: github.fetch, now: () => clock })
  const count = (method: string, pattern: RegExp) =>
    github.calls.filter((call) => call.method === method && pattern.test(call.path)).length
  return {
    apps,
    github,
    mints: () => count('POST', /access_tokens$/),
    lookups: () => count('GET', /\/installation$/),
    advance: (ms: number) => {
      clock += ms
    },
  }
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(GitHubAppError)
  return error instanceof Error ? error.message : ''
}

describe('installation tokens', () => {
  it('signs a short RS256 JWT as the App and mints once, then serves the cache', async () => {
    const { apps, github, mints, lookups } = setup()
    expect(await apps.installationToken(APP, 'Octo-Org')).toBe(github.minted[0])
    const jwt = github.calls[0]?.authorization?.replace('Bearer ', '') ?? ''
    expect(decodeProtectedHeader(jwt)).toMatchObject({ alg: 'RS256', typ: 'JWT' })
    const claims = decodeJwt(jwt)
    expect(claims.iss).toBe(TEST_CLIENT_ID)
    expect((claims.exp ?? 0) - (claims.iat ?? 0)).toBeLessThanOrEqual(600)
    expect(claims.exp).toBe(NOW / 1000 + 540)
    expect(await apps.installationToken(APP, 'octo-org')).toBe(github.minted[0])
    expect({ mints: mints(), lookups: lookups() }).toEqual({ mints: 1, lookups: 2 })
  })

  it('looks up a user on /users and an organization on /orgs', async () => {
    const { apps, github } = setup()
    await apps.installationToken(APP, 'octocat')
    await apps.installationToken(APP, 'octo-org')
    expect(github.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'GET /users/octocat/installation',
      'POST /app/installations/42/access_tokens',
      'GET /users/octo-org/installation',
      'GET /orgs/octo-org/installation',
      'POST /app/installations/41/access_tokens',
    ])
  })

  it('mints a new token a tenth of its life before it expires, at most five minutes', async () => {
    const { apps, github, mints, advance } = setup()
    const first = await apps.installationToken(APP, 'octocat')
    advance(54 * 60_000)
    expect(await apps.installationToken(APP, 'octocat')).toBe(first)
    advance(2 * 60_000)
    const second = await apps.installationToken(APP, 'octocat')
    expect(second).toBe(github.minted[1])
    expect(second).not.toBe(first)
    expect(mints()).toBe(2)
  })

  it('runs one lookup and one mint for callers that ask at once', async () => {
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const { apps, mints, lookups } = setup({ beforeMint: async () => held })
    const asks = Array.from({ length: 5 }, async () => apps.installationToken(APP, 'octocat'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    release()
    const tokens = await Promise.all(asks)
    expect(new Set(tokens).size).toBe(1)
    expect({ mints: mints(), lookups: lookups() }).toEqual({ mints: 1, lookups: 1 })
  })

  it('answers null for an owner without the App and keeps that answer for ten minutes', async () => {
    const { apps, lookups, mints, advance } = setup()
    expect(await apps.installationToken(APP, 'globex')).toBeNull()
    expect(await apps.installationToken(APP, 'globex')).toBeNull()
    expect(lookups()).toBe(2)
    advance(10 * 60_000 + 1)
    expect(await apps.installationToken(APP, 'globex')).toBeNull()
    expect({ lookups: lookups(), mints: mints() }).toEqual({ lookups: 4, mints: 0 })
  })

  it('forgets an installation that was removed and says so', async () => {
    const installed: FakeGitHubOptions['installed'] = { octocat: { id: 42, type: 'User' } }
    const { apps, advance } = setup({ installed, tokenLifetimeMs: 60_000 })
    await apps.installationToken(APP, 'octocat')
    delete installed.octocat
    advance(59_000)
    expect(await refusal(apps.installationToken(APP, 'octocat'))).toBe(
      'The GitHub App is no longer installed on octocat',
    )
    expect(await apps.installationToken(APP, 'octocat')).toBeNull()
  })

  it('drops what it cached for an App that was forgotten', async () => {
    const { apps, mints } = setup()
    await apps.installationToken(APP, 'octocat')
    apps.forget(APP)
    await apps.installationToken(APP, 'octocat')
    expect(mints()).toBe(2)
  })
})

describe('signing in as the App', () => {
  it("reports the App's bot login, owners and permissions, and primes the installations", async () => {
    const { apps, lookups } = setup()
    expect(await apps.signIn(APP)).toEqual({
      name: 'Octo App',
      bot: 'octo-app[bot]',
      owners: ['octo-org', 'octocat'],
      permissions: { contents: 'write', metadata: 'read' },
    })
    await apps.installationToken(APP, 'octo-org')
    expect(lookups()).toBe(0)
  })

  it('refuses a key GitHub does not accept, naming the reason', async () => {
    const other = testAppKey()
    const { apps } = setup()
    const message = await refusal(apps.signIn({ ...APP, private_key: other.privateKey }))
    expect(message).toBe("GitHub refused the App's key (401: A JSON web token could not be decoded)")
  })

  it('refuses a key that is not an RSA private key without quoting it', async () => {
    const { apps, github } = setup()
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' })
    expect(await refusal(apps.signIn({ ...APP, private_key: ec.toString() }))).toBe(
      'A GitHub App key is an RSA private key',
    )
    const garbage = '-----BEGIN RSA PRIVATE KEY-----\nnot-a-key-at-all\n-----END RSA PRIVATE KEY-----'
    const message = await refusal(apps.signIn({ ...APP, private_key: garbage }))
    expect(message).toBe('The private key is not a PEM private key')
    expect(github.calls).toEqual([])
  })
})

describe('errors', () => {
  it('redact the key, the JWT and tokens GitHub echoes, and stay short', async () => {
    let echo = ''
    const { github } = setup()
    const echoing: typeof github.fetch = async (input, init) => {
      const jwt = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? ''
      echo = `bad ${jwt} for ${KEY.privateKey} after ${github.minted.join(' ')}`
      const path = new URL(input instanceof Request ? input.url : input).pathname
      return path.includes('globex')
        ? new Response(JSON.stringify({ message: echo }), { status: 500 })
        : github.fetch(input, init)
    }
    const echoApps = createGitHubApps({ fetch: echoing, now: () => NOW })
    const token = (await echoApps.installationToken(APP, 'octocat')) ?? 'missing'
    const message = await refusal(echoApps.installationToken(APP, 'globex'))
    expect(message.startsWith('GitHub answered the installation lookup with 500: bad [redacted] for [redacted]')).toBe(
      true,
    )
    expect(message).not.toContain(token)
    expect(message).not.toContain('PRIVATE KEY')
    expect(message.length).toBeLessThanOrEqual(303)
    expect(echo).toContain(token)
  })

  it('redact the JWT from a network failure', async () => {
    const apps = createGitHubApps({
      fetch: async (_input, init) => {
        const jwt = new Headers(init?.headers).get('authorization') ?? ''
        return Promise.reject(new Error(`socket closed while sending ${jwt}`))
      },
      now: () => NOW,
    })
    const message = await refusal(apps.signIn(APP))
    expect(message).toBe('GitHub could not be reached: socket closed while sending Bearer [redacted]')
  })
})

describe('the stored App', () => {
  it('parses only JSON with a client id and a key', () => {
    expect(parseAppKey(JSON.stringify(APP))).toEqual(APP)
    expect(parseAppKey('{"client_id":"Iv1.x"}')).toBeNull()
    expect(parseAppKey('not json')).toBeNull()
  })
})
