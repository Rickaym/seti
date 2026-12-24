import { createHash, type KeyObject } from 'node:crypto'
import { isRecord } from '@seti/shared'
import { SignJWT } from 'jose'
import { errorText } from './error-text.js'
import { BoundedCache } from './github-app-cache.js'
import { KeyError, privateKey } from './jwt-keys.js'
import { marginOf, redact } from './token-minter.js'

/** A GitHub App a credential holds: the client id (or App id) and the private key, as stored. */
export interface GitHubAppKey {
  client_id: string
  private_key: string
}

/** What GitHub says about an App when Seti signs in as it. */
export interface GitHubAppInfo {
  name: string
  bot: string
  owners: string[]
  permissions: Record<string, string>
}

export interface GitHubAppDeps {
  fetch: typeof fetch
  now: () => number
}

/**
 * A sign-in, lookup or token request GitHub refused or that failed; the message holds no key, JWT
 * or token. `repeated` marks a failure served again from the short failure cache.
 */
export class GitHubAppError extends Error {
  readonly repeated: boolean

  constructor(message: string, repeated = false) {
    super(message)
    this.repeated = repeated
  }
}

const API = 'https://api.github.com'
const JWT_SECONDS = 9 * 60
const CLOCK_SKEW_SECONDS = 60
const INSTALLATION_TTL_MS = 10 * 60_000
const FAILURE_TTL_MS = 60_000
/** One deadline for every call of a lookup and mint, inside the proxy's 30 second ask wait. */
const DEADLINE_MS = 20_000
const UNKNOWN_LIFETIME_MS = 5 * 60_000
const CACHE_MAX = 500
const HEADER_SAFE = /^[\x21-\x7E]+$/

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)

/** The stored App, or null when the JSON is not one. */
export function parseAppKey(json: string): GitHubAppKey | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  const clientId = isRecord(parsed) ? text(parsed.client_id) : null
  const key = isRecord(parsed) ? text(parsed.private_key) : null
  return clientId === null || key === null ? null : { client_id: clientId, private_key: key }
}

/** A short digest of an App and its key, so caches never mix two keys. */
export const appFingerprint = (app: GitHubAppKey) =>
  createHash('sha256').update(`${app.client_id}\n${app.private_key}`).digest('hex').slice(0, 16)

function singleFlight<T>() {
  const running = new Map<string, Promise<T>>()
  return async (key: string, run: () => Promise<T>): Promise<T> => {
    const existing = running.get(key)
    if (existing !== undefined) {
      return existing
    }
    const next = run()
    running.set(key, next)
    void next.catch(() => undefined).finally(() => running.delete(key))
    return next
  }
}

function permissionsOf(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
    return {}
  }
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => text(entry[1]) !== null))
}

interface Answer {
  status: number
  body: unknown
}

interface CachedToken {
  token: string
  mintedAt: number
  expiresAt: number
}

/** One sign-in's secrets: the key, then the JWT and token it makes, all redacted from errors. */
class Session {
  readonly used: string[]
  private jwt: string | null = null
  private readonly app: GitHubAppKey
  private readonly deps: GitHubAppDeps
  private readonly signal = AbortSignal.timeout(DEADLINE_MS)

  constructor(app: GitHubAppKey, deps: GitHubAppDeps, known: readonly string[] = []) {
    this.app = app
    this.deps = deps
    this.used = [app.private_key, ...known]
  }

  /** The App's JWT: RS256, issued a minute back for clock drift, nine minutes ahead. */
  private async bearer(): Promise<string> {
    if (this.jwt !== null) {
      return this.jwt
    }
    let key: KeyObject
    try {
      key = privateKey(this.app.private_key)
    } catch (e) {
      throw new GitHubAppError(e instanceof KeyError ? e.message : 'The private key cannot be read')
    }
    if (key.asymmetricKeyType !== 'rsa') {
      throw new GitHubAppError('A GitHub App key is an RSA private key')
    }
    const now = Math.floor(this.deps.now() / 1000)
    this.jwt = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(this.app.client_id)
      .setIssuedAt(now - CLOCK_SKEW_SECONDS)
      .setExpirationTime(now + JWT_SECONDS)
      .sign(key)
    this.used.push(this.jwt)
    return this.jwt
  }

  async call(method: 'GET' | 'POST', path: string): Promise<Answer> {
    const jwt = await this.bearer()
    let res: Response
    try {
      res = await this.deps.fetch(`${API}${path}`, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${jwt}`,
          'user-agent': 'seti',
          'x-github-api-version': '2022-11-28',
        },
        redirect: 'error',
        signal: this.signal,
      })
    } catch (e) {
      throw this.error(`GitHub could not be reached: ${errorText(e)}`)
    }
    const body: unknown = await res.json().catch(() => null)
    return { status: res.status, body }
  }

  error(reason: string): GitHubAppError {
    return new GitHubAppError(redact(reason, this.used))
  }

  /** GitHub's refusal in words: a 401 is the key, anything else names what was asked. */
  refusal(what: string, answer: Answer): GitHubAppError {
    const message = isRecord(answer.body) ? text(answer.body.message) : null
    const said = message === null ? '' : `: ${message}`
    const status = String(answer.status)
    return this.error(
      answer.status === 401
        ? `GitHub refused the App's key (${status}${said})`
        : `GitHub answered ${what} with ${status}${said}`,
    )
  }
}

/**
 * Signs in as GitHub Apps and mints their installation tokens. Installations and an App's
 * owner list are cached for ten minutes, a miss included; tokens until a tenth of their life
 * before they expire; failures for a minute. One lookup, list and mint runs per App and owner
 * or installation at a time; waiting callers share it. Every cache is bounded and drops its
 * oldest entries.
 */
export function createGitHubApps(deps: GitHubAppDeps) {
  const installations = new BoundedCache<number | null>(CACHE_MAX, deps.now)
  const ownerLists = new BoundedCache<string[]>(CACHE_MAX, deps.now)
  const tokens = new BoundedCache<CachedToken>(CACHE_MAX, deps.now)
  const failures = new BoundedCache<string>(CACHE_MAX, deps.now)
  const lookups = singleFlight<number | null>()
  const lists = singleFlight<string[]>()
  const mints = singleFlight<string | null>()
  const signIns = singleFlight<GitHubAppInfo>()

  /** Runs a GitHub call unless it failed within the last minute, remembering a new failure. */
  const guarded = async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const failed = failures.get(key)
    if (failed !== undefined) {
      throw new GitHubAppError(failed, true)
    }
    try {
      return await run()
    } catch (e) {
      const error = e instanceof GitHubAppError ? e : new GitHubAppError('The GitHub App sign-in failed')
      failures.set(key, error.message, FAILURE_TTL_MS)
      throw error
    }
  }

  const listOwners = async (session: Session, fingerprint: string): Promise<string[]> => {
    const list = await session.call('GET', '/app/installations?per_page=100')
    if (list.status !== 200 || !Array.isArray(list.body)) {
      throw session.refusal('the installation list', list)
    }
    const owners = list.body.flatMap((entry: unknown) => {
      const login = isRecord(entry) && isRecord(entry.account) ? text(entry.account.login) : null
      const id = isRecord(entry) ? entry.id : null
      if (login === null || typeof id !== 'number') {
        return []
      }
      installations.set(`${fingerprint}:${login.toLowerCase()}`, id, INSTALLATION_TTL_MS)
      return [login.toLowerCase()]
    })
    const sorted = [...new Set(owners)].toSorted((a, b) => a.localeCompare(b, 'en'))
    ownerLists.set(fingerprint, sorted, INSTALLATION_TTL_MS)
    return sorted
  }

  const lookup = async (session: Session, key: string, owner: string): Promise<number | null> => {
    const name = encodeURIComponent(owner)
    for (const path of [`/users/${name}/installation`, `/orgs/${name}/installation`]) {
      const answer = await session.call('GET', path)
      const id = isRecord(answer.body) ? answer.body.id : null
      if (answer.status === 200 && typeof id === 'number') {
        installations.set(key, id, INSTALLATION_TTL_MS)
        return id
      }
      if (answer.status !== 404) {
        throw session.refusal('the installation lookup', answer)
      }
    }
    installations.set(key, null, INSTALLATION_TTL_MS)
    return null
  }

  const installationOf = async (session: Session, fingerprint: string, owner: string) => {
    const key = `${fingerprint}:${owner}`
    const cached = installations.get(key)
    if (cached !== undefined) {
      return cached
    }
    return lookups(key, async () => guarded(`lookup:${key}`, async () => lookup(session, key, owner)))
  }

  /** A fresh installation token; null when GitHub says the installation is gone. */
  const mint = async (session: Session, fingerprint: string, owner: string, id: number): Promise<string | null> => {
    const answer = await session.call('POST', `/app/installations/${String(id)}/access_tokens`)
    if (answer.status === 404) {
      installations.set(`${fingerprint}:${owner}`, null, INSTALLATION_TTL_MS)
      return null
    }
    if (answer.status !== 201) {
      throw session.refusal('the token request', answer)
    }
    const token = isRecord(answer.body) ? text(answer.body.token) : null
    if (token === null || !HEADER_SAFE.test(token)) {
      throw session.error('GitHub answered the token request without a token Seti can send')
    }
    const mintedAt = deps.now()
    const expires = Date.parse(isRecord(answer.body) ? (text(answer.body.expires_at) ?? '') : '')
    const expiresAt = Number.isFinite(expires) && expires > mintedAt ? expires : mintedAt + UNKNOWN_LIFETIME_MS
    const minted = { token, mintedAt, expiresAt }
    tokens.set(`${fingerprint}:${String(id)}`, minted, expiresAt - marginOf(minted) - mintedAt)
    return token
  }

  const signIn = async (app: GitHubAppKey): Promise<GitHubAppInfo> => {
    const session = new Session(app, deps)
    const me = await session.call('GET', '/app')
    const slug = isRecord(me.body) ? text(me.body.slug) : null
    if (me.status !== 200 || !isRecord(me.body) || slug === null) {
      throw session.refusal('the App sign-in', me)
    }
    const owners = await listOwners(session, appFingerprint(app))
    return {
      name: text(me.body.name) ?? slug,
      bot: `${slug}[bot]`,
      owners,
      permissions: permissionsOf(me.body.permissions),
    }
  }

  const known = (fingerprint: string) => tokens.withPrefix(`${fingerprint}:`).map((cached) => cached.token)

  return {
    /** Signs in as the App and lists where it is installed; throws GitHubAppError on a refusal. */
    signIn: async (app: GitHubAppKey): Promise<GitHubAppInfo> => signIns(appFingerprint(app), async () => signIn(app)),
    /** Owners the App is installed on, from the cache while fresh. */
    owners: async (app: GitHubAppKey): Promise<string[]> => {
      const fingerprint = appFingerprint(app)
      const cached = ownerLists.get(fingerprint)
      if (cached !== undefined) {
        return cached
      }
      const session = new Session(app, deps)
      return lists(fingerprint, async () =>
        guarded(`list:${fingerprint}`, async () => listOwners(session, fingerprint)),
      )
    },
    /** Whether the cache already knows the App is installed on the owner; never asks GitHub. */
    knownInstalled: (app: GitHubAppKey, owner: string): boolean =>
      typeof installations.get(`${appFingerprint(app)}:${owner.toLowerCase()}`) === 'number',
    /**
     * The installation token for the owner, from the cache while fresh; null only when GitHub says
     * the App is not installed there. Any other failure throws GitHubAppError.
     */
    installationToken: async (app: GitHubAppKey, owner: string): Promise<string | null> => {
      const name = owner.toLowerCase()
      const fingerprint = appFingerprint(app)
      const session = new Session(app, deps, known(fingerprint))
      const id = await installationOf(session, fingerprint, name)
      if (id === null) {
        return null
      }
      const key = `${fingerprint}:${String(id)}`
      const cached = tokens.get(key)
      if (cached !== undefined) {
        return cached.token
      }
      return mints(key, async () => guarded(`mint:${key}`, async () => mint(session, fingerprint, name, id)))
    },
    /** Drops everything cached for an App that was replaced or cleared. */
    forget: (app: GitHubAppKey): void => {
      const fingerprint = appFingerprint(app)
      for (const cache of [installations, tokens, failures]) {
        cache.dropMatching((key) => key.includes(`${fingerprint}:`))
      }
      ownerLists.dropMatching((key) => key === fingerprint)
      failures.dropMatching((key) => key === `list:${fingerprint}`)
    },
  }
}
