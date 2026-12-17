import { randomBytes } from 'node:crypto'

/** How long a direct sign-in waits for its callback, and how long its result page stays. */
const SIGN_IN_TTL_MS = 10 * 60 * 1000

const MAX_PENDING = 200

/** What a callback may act on, fixed when the user started the sign-in. */
export interface PendingSignIn<T> {
  /** Whose browser started it: the callback must come from the same one. */
  owner: string
  /** The server and the scope, a repo or an agent, the sign-in is for. */
  server: string
  scope: string
  returnTo: string
  plan: T
}

export type TakeResult<T> =
  { ok: true; pending: PendingSignIn<T> } | { ok: false; reason: 'unknown' | 'expired' | 'other_session' }

interface Held<T> {
  pending: PendingSignIn<T>
  expiresAt: number
}

const token = () => randomBytes(32).toString('base64url')

/**
 * The `state` values Seti issued for direct sign-ins: each works once, for its owner, within the
 * time to live. A newer sign-in for the same server, scope and owner replaces the older one.
 */
export function createSignInStates<T>(ttlMs: number = SIGN_IN_TTL_MS, now: () => number = Date.now) {
  const held = new Map<string, Held<T>>()

  const sweep = () => {
    const at = now()
    for (const [state, entry] of held) {
      if (entry.expiresAt <= at) {
        held.delete(state)
      }
    }
  }

  const issue = (pending: PendingSignIn<T>): string => {
    sweep()
    for (const [state, entry] of held) {
      const same = entry.pending
      if (same.owner === pending.owner && same.server === pending.server && same.scope === pending.scope) {
        held.delete(state)
      }
    }
    if (held.size >= MAX_PENDING) {
      const oldest = held.keys().next().value
      if (oldest !== undefined) {
        held.delete(oldest)
      }
    }
    const state = token()
    held.set(state, { pending, expiresAt: now() + ttlMs })
    return state
  }

  /** The sign-in a callback's state names; another owner's attempt leaves it in place. */
  const take = (state: string, owner: string): TakeResult<T> => {
    const entry = held.get(state)
    if (entry === undefined) {
      return { ok: false, reason: 'unknown' }
    }
    if (entry.expiresAt <= now()) {
      held.delete(state)
      return { ok: false, reason: 'expired' }
    }
    if (entry.pending.owner !== owner) {
      return { ok: false, reason: 'other_session' }
    }
    held.delete(state)
    return { ok: true, pending: entry.pending }
  }

  return { issue, take }
}

/** How a callback ended, kept under an id after the code left the address bar. */
export interface SignInResult {
  owner: string
  title: string
  message: string | null
  returnTo: string
}

/** Results by an unguessable id, readable only by their owner, until they expire or are taken. */
export function createSignInResults(ttlMs: number = SIGN_IN_TTL_MS, now: () => number = Date.now) {
  const held = new Map<string, { result: SignInResult; expiresAt: number }>()

  const put = (result: SignInResult): string => {
    const at = now()
    for (const [id, entry] of held) {
      if (entry.expiresAt <= at) {
        held.delete(id)
      }
    }
    if (held.size >= MAX_PENDING) {
      const oldest = held.keys().next().value
      if (oldest !== undefined) {
        held.delete(oldest)
      }
    }
    const id = token()
    held.set(id, { result, expiresAt: at + ttlMs })
    return id
  }

  const read = (id: string, owner: string): SignInResult | null => {
    const entry = held.get(id)
    if (entry === undefined || entry.expiresAt <= now() || entry.result.owner !== owner) {
      return null
    }
    return entry.result
  }

  /** Reads a result once: its owner's read removes it, another owner's leaves it in place. */
  const take = (id: string, owner: string): SignInResult | null => {
    const result = read(id, owner)
    if (result !== null) {
      held.delete(id)
    }
    return result
  }

  return { put, read, take }
}
