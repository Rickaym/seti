import { createHash, type KeyObject } from 'node:crypto'
import { isRecord } from '@seti/shared'
import { SignJWT } from 'jose'
import { errorText } from './error-text.js'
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

/** A sign-in or token request GitHub refused; the message holds no key, JWT or token. */
export class GitHubAppError extends Error {}

const API = 'https://api.github.com'
const JWT_SECONDS = 9 * 60
const CLOCK_SKEW_SECONDS = 60
const INSTALLATION_TTL_MS = 10 * 60_000
const FETCH_TIMEOUT_MS = 15_000
const UNKNOWN_LIFETIME_MS = 5 * 60_000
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
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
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
 * Signs in as GitHub Apps and mints their installation tokens. Installations are cached for ten
 * minutes, a miss included; tokens until a tenth of their life before they expire. One lookup,
 * sign-in and mint runs per App and owner or installation at a time; waiting callers share it.
 */
export function createGitHubApps(deps: GitHubAppDeps) {
  const installations = new Map<string, { id: number | null; at: number }>()
  const tokens = new Map<string, CachedToken>()
  const lookups = singleFlight<number | null>()
  const mints = singleFlight<CachedToken>()
  const signIns = singleFlight<GitHubAppInfo>()
  const cachedTokens = (fingerprint: string) =>
    [...tokens].flatMap(([key, cached]) => (key.startsWith(`${fingerprint}:`) ? [cached.token] : []))

  const lookup = async (session: Session, key: string, owner: string): Promise<number | null> => {
    const name = encodeURIComponent(owner)
    for (const path of [`/users/${name}/installation`, `/orgs/${name}/installation`]) {
      const answer = await session.call('GET', path)
      const id = isRecord(answer.body) ? answer.body.id : null
      if (answer.status === 200 && typeof id === 'number') {
        installations.set(key, { id, at: deps.now() })
        return id
      }
      if (answer.status !== 404) {
        throw session.refusal('the installation lookup', answer)
      }
    }
    installations.set(key, { id: null, at: deps.now() })
    return null
  }

  const installationOf = async (session: Session, fingerprint: string, owner: string) => {
    const key = `${fingerprint}:${owner}`
    const cached = installations.get(key)
    if (cached !== undefined && deps.now() - cached.at < INSTALLATION_TTL_MS) {
      return cached.id
    }
    return lookups(key, async () => lookup(session, key, owner))
  }

  const mint = async (session: Session, fingerprint: string, owner: string, id: number): Promise<CachedToken> => {
    const answer = await session.call('POST', `/app/installations/${String(id)}/access_tokens`)
    if (answer.status === 404) {
      installations.delete(`${fingerprint}:${owner}`)
      throw session.error(`The GitHub App is no longer installed on ${owner}`)
    }
    if (answer.status !== 201) {
      throw session.refusal('the token request', answer)
    }
    const token = isRecord(answer.body) ? text(answer.body.token) : null
    if (token === null || !HEADER_SAFE.test(token)) {
      throw session.error('GitHub answered the token request without a token Seti can send')
    }
    session.used.push(token)
    const mintedAt = deps.now()
    const expires = Date.parse(isRecord(answer.body) ? (text(answer.body.expires_at) ?? '') : '')
    const minted = {
      token,
      mintedAt,
      expiresAt: Number.isFinite(expires) && expires > mintedAt ? expires : mintedAt + UNKNOWN_LIFETIME_MS,
    }
    tokens.set(`${fingerprint}:${String(id)}`, minted)
    return minted
  }

  const signIn = async (app: GitHubAppKey): Promise<GitHubAppInfo> => {
    const session = new Session(app, deps)
    const fingerprint = appFingerprint(app)
    const me = await session.call('GET', '/app')
    const slug = isRecord(me.body) ? text(me.body.slug) : null
    if (me.status !== 200 || !isRecord(me.body) || slug === null) {
      throw session.refusal('the App sign-in', me)
    }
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
      installations.set(`${fingerprint}:${login.toLowerCase()}`, { id, at: deps.now() })
      return [login.toLowerCase()]
    })
    return {
      name: text(me.body.name) ?? slug,
      bot: `${slug}[bot]`,
      owners: [...new Set(owners)].toSorted((a, b) => a.localeCompare(b, 'en')),
      permissions: permissionsOf(me.body.permissions),
    }
  }

  return {
    /** Signs in as the App and lists where it is installed; throws GitHubAppError on a refusal. */
    signIn: async (app: GitHubAppKey): Promise<GitHubAppInfo> => signIns(appFingerprint(app), async () => signIn(app)),
    /** The installation token for the owner, from the cache while fresh; null when not installed. */
    installationToken: async (app: GitHubAppKey, owner: string): Promise<string | null> => {
      const name = owner.toLowerCase()
      const fingerprint = appFingerprint(app)
      const session = new Session(app, deps, cachedTokens(fingerprint))
      const id = await installationOf(session, fingerprint, name)
      if (id === null) {
        return null
      }
      const key = `${fingerprint}:${String(id)}`
      const cached = tokens.get(key)
      if (cached !== undefined && cached.expiresAt - marginOf(cached) > deps.now()) {
        return cached.token
      }
      return (await mints(key, async () => mint(session, fingerprint, name, id))).token
    },
    /** Drops every cached installation and token of an App that was replaced or cleared. */
    forget: (app: GitHubAppKey): void => {
      const prefix = `${appFingerprint(app)}:`
      for (const map of [installations, tokens]) {
        for (const key of [...map.keys()].filter((each) => each.startsWith(prefix))) {
          map.delete(key)
        }
      }
    },
  }
}
