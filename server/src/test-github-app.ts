import { createPublicKey, generateKeyPairSync } from 'node:crypto'
import { jwtVerify } from 'jose'

/** A fresh RSA key pair for a test App; never a real key. */
export function testAppKey(): { privateKey: string; publicKey: string } {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  })
}

export const TEST_CLIENT_ID = 'Iv1.0123abcd4567ef89'

export interface FakeCall {
  method: string
  path: string
  authorization: string | null
}

interface Refusal {
  status: number
  message: string
}

export interface FakeGitHubOptions {
  publicKey: string
  now: () => number
  /** Owners the App is installed on, with the installation id and the kind of account. */
  installed?: Record<string, { id: number; type: 'User' | 'Organization' }>
  tokenLifetimeMs?: number
  /** A refusal GitHub answers instead, by what was asked. */
  refuse?: Partial<Record<'app' | 'installations' | 'lookup' | 'mint', Refusal>>
  /** Runs before each token is answered, so a test can hold mints in flight. */
  beforeMint?: () => Promise<void>
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** api.github.com for one App: checks the JWT's signature and issuer, answers from a script. */
export function fakeGitHub(options: FakeGitHubOptions) {
  const calls: FakeCall[] = []
  const minted: string[] = []
  const installed = options.installed ?? {}
  const NOT_FOUND = () => json(404, { message: 'Not Found' })
  const lookup = (path: string) => {
    const match = /^\/(users|orgs)\/([^/]+)\/installation$/.exec(path)
    const entry = installed[match?.[2] ?? '']
    const kind = match?.[1] === 'users' ? 'User' : 'Organization'
    return entry?.type === kind ? json(200, { id: entry.id }) : NOT_FOUND()
  }
  const mint = async (id: string) => {
    if (!Object.values(installed).some((entry) => String(entry.id) === id)) {
      return NOT_FOUND()
    }
    await options.beforeMint?.()
    const token = `ghs_${String(minted.length + 1).padStart(36, 'T')}`
    minted.push(token)
    const expiresAt = new Date(options.now() + (options.tokenLifetimeMs ?? 3_600_000)).toISOString()
    return json(201, { token, expires_at: expiresAt })
  }
  const answer = async (method: string, path: string): Promise<Response> => {
    if (method === 'GET' && path === '/app') {
      return json(200, { slug: 'octo-app', name: 'Octo App', permissions: { contents: 'write', metadata: 'read' } })
    }
    if (method === 'GET' && path === '/app/installations?per_page=100') {
      return json(
        200,
        Object.entries(installed).map(([login, { id }]) => ({ id, account: { login } })),
      )
    }
    if (method === 'GET' && path.endsWith('/installation')) {
      return lookup(path)
    }
    const minting = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path)
    return method === 'POST' && minting?.[1] !== undefined ? mint(minting[1]) : NOT_FOUND()
  }
  const kindOf = (method: string, path: string) => {
    if (path === '/app') {
      return 'app'
    }
    if (path.startsWith('/app/installations?')) {
      return 'installations'
    }
    return method === 'POST' ? 'mint' : 'lookup'
  }
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = init?.method ?? 'GET'
    const authorization = new Headers(init?.headers).get('authorization')
    const path = `${url.pathname}${url.search}`
    calls.push({ method, path, authorization })
    if (url.origin !== 'https://api.github.com') {
      return NOT_FOUND()
    }
    const jwt = authorization?.replace(/^Bearer /, '') ?? ''
    const verified = await jwtVerify(jwt, createPublicKey(options.publicKey), {
      issuer: TEST_CLIENT_ID,
      currentDate: new Date(options.now()),
    }).catch(() => null)
    if (verified === null) {
      return json(401, { message: 'A JSON web token could not be decoded' })
    }
    const refusal = options.refuse?.[kindOf(method, path)]
    return refusal === undefined ? answer(method, path) : json(refusal.status, { message: refusal.message })
  }
  return { fetch, calls, minted }
}
