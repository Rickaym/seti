import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { Context } from 'hono'
import { credential } from './credentials.js'

/** Who a local request speaks for: the user (browser, scripts) or the EA voice bot. */
type LocalCaller = 'user' | 'ea'

/** Shorter values are refused, so a mistyped credential cannot become a guessable token. */
const TOKEN_MIN = 32
const SESSION_LABEL = 'seti-local-session'

export interface LocalTokens {
  user: string | null
  ea: string | null
}

export interface LocalAuth {
  /** The caller a request's bearer token names, or null. */
  identify: (c: Context) => LocalCaller | null
  /** The caller a presented token belongs to, or null. */
  caller: (token: string) => LocalCaller | null
  /**
   * What a browser session the user token started keeps, so a new token ends it: a digest of an
   * HMAC of the token, never the token. Null without a user token.
   */
  sessionKey: string | null
  /** Whether a cookie is the stateless one this token signed browsers in with before sessions. */
  signedInBefore: (cookie: string | undefined) => boolean
}

const digest = (value: string) => createHash('sha256').update(value).digest()

const usable = (token: string | null) => (token !== null && token.length >= TOKEN_MIN ? token : null)

export function readLocalTokens(): LocalTokens {
  return { user: usable(credential('local-token-user')), ea: usable(credential('local-token-ea')) }
}

const BEARER = /^Bearer\s+(\S+)$/i

/** Verifies local tokens in constant time. */
export function localAuth(tokens: LocalTokens): LocalAuth {
  const known = (['user', 'ea'] as const).flatMap((caller) => {
    const token = usable(tokens[caller])
    return token === null ? [] : [{ caller, digest: digest(token) }]
  })
  const user = usable(tokens.user)
  const sessionKey =
    user === null
      ? null
      : createHash('sha256').update(createHmac('sha256', user).update(SESSION_LABEL).digest()).digest('base64url')
  const caller = (token: string): LocalCaller | null => {
    const presented = digest(token)
    return known.find((entry) => timingSafeEqual(entry.digest, presented))?.caller ?? null
  }
  return {
    identify: (c) => {
      const bearer = BEARER.exec(c.req.header('authorization') ?? '')?.[1]
      return bearer === undefined ? null : caller(bearer)
    },
    caller,
    sessionKey,
    signedInBefore: (cookie) => {
      if (sessionKey === null || cookie === undefined) {
        return false
      }
      const presented = createHash('sha256').update(Buffer.from(cookie, 'base64url')).digest('base64url')
      return presented.length === sessionKey.length && timingSafeEqual(Buffer.from(presented), Buffer.from(sessionKey))
    },
  }
}

let fromCredentials: LocalAuth | null = null

/** Local auth from the server's credentials, read once. */
export function defaultLocalAuth(): LocalAuth {
  fromCredentials ??= localAuth(readLocalTokens())
  return fromCredentials
}
