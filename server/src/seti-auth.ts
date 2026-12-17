import { createHash, randomBytes } from 'node:crypto'
import { deviceLabel, normalizeSetupCode } from '@seti/shared'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { AUTH_IDLE_DAYS, AUTH_MAX_DAYS, type PublicAccess } from './config.js'
import { closeSessionHolds } from './session-holds.js'
import { setupCodeCommand } from './setup-code-command.js'
import { authSettingsRows, passkeyRows, sessionRows, setupCodeRows, type SessionListRow } from './store/auth.js'

const DAY_MS = 24 * 60 * 60 * 1000
/** Seen times are written at most this often, so polling does not write on every request. */
const SEEN_EVERY_MS = 60_000
const TOKEN_BYTES = 32
const TOKEN = /^[A-Za-z0-9_-]{43}$/

/** Over https the cookie takes the __Host- prefix: Secure, host-only and for every path. */
const cookieName = (secure: boolean) => (secure ? '__Host-seti_session' : 'seti_session')

const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url')

export interface SessionLimits {
  idleMs: number
  maxMs: number
}

const LIMITS: SessionLimits = { idleMs: AUTH_IDLE_DAYS * DAY_MS, maxMs: AUTH_MAX_DAYS * DAY_MS }

/** Who a browser session belongs to, as requests carry it. */
export interface SessionIdentity {
  id: string
  passkey: string | null
  /** The local token's digest for a local-token session; null for a passkey session. */
  localKey: string | null
}

const live = (row: SessionListRow, at: Date, limits: SessionLimits) =>
  row.expires_at > at.toISOString() && Date.parse(row.last_seen_at) + limits.idleMs > at.getTime()

/** The live session the request's cookie names; an expired one is deleted on the way. */
export async function requestSession(
  c: Context,
  secure: boolean,
  at: Date = new Date(),
  limits: SessionLimits = LIMITS,
): Promise<SessionIdentity | null> {
  const token = getCookie(c, cookieName(secure)) ?? ''
  if (!TOKEN.test(token)) {
    return null
  }
  const row = await sessionRows.byTokenHash(hashToken(token))
  if (row === undefined) {
    return null
  }
  if (!live(row, at, limits)) {
    await endSessions([row.id])
    return null
  }
  if (at.getTime() - Date.parse(row.last_seen_at) >= SEEN_EVERY_MS) {
    await sessionRows.seen(row.id, at.toISOString())
  }
  return { id: row.id, passkey: row.passkey_name, localKey: row.local_key }
}

export interface NewSession {
  /** Null for a session no passkey started, such as a demo visitor's or a local-token one. */
  passkeyId: string | null
  /** The local token's digest, for a session the local token started on loopback. */
  localKey?: string
  host: string
  secure: boolean
  ip: string | null
}

/** Signs the browser in with a fresh session id, ending the one its cookie held before. */
export async function startSession(c: Context, session: NewSession, at: Date = new Date()): Promise<string> {
  const name = cookieName(session.secure)
  const previous = getCookie(c, name)
  if (previous !== undefined && TOKEN.test(previous)) {
    await sessionsGone([await sessionRows.deleteByTokenHash(hashToken(previous))])
  }
  const token = randomBytes(TOKEN_BYTES).toString('base64url')
  const id = randomBytes(12).toString('base64url')
  await sessionRows.insert({
    id,
    token_hash: hashToken(token),
    passkey_id: session.passkeyId,
    host: session.host,
    user_agent: '',
    device: deviceLabel(c.req.header('user-agent') ?? ''),
    local_key: session.localKey ?? null,
    ip: session.ip,
    created_at: at.toISOString(),
    last_seen_at: at.toISOString(),
    expires_at: new Date(at.getTime() + LIMITS.maxMs).toISOString(),
  })
  setCookie(c, name, token, {
    path: '/',
    httpOnly: true,
    secure: session.secure,
    sameSite: session.localKey === undefined ? 'Lax' : 'Strict',
    maxAge: Math.floor(LIMITS.maxMs / 1000),
  })
  return id
}

/** Ends the browser's own session and clears its cookie. */
export async function endSession(c: Context, secure: boolean): Promise<void> {
  const name = cookieName(secure)
  const token = getCookie(c, name)
  if (token !== undefined && TOKEN.test(token)) {
    await sessionsGone([await sessionRows.deleteByTokenHash(hashToken(token))])
  }
  deleteCookie(c, name, { path: '/', secure })
}

/** What ending browser sessions took away: the sessions, and the push their browsers turned on. */
export interface EndedSessions {
  ids: string[]
  /** Labels of the push subscriptions dropped with them. */
  push: string[]
}

/**
 * After sessions are gone from the store: closes the terminals and streams they hold open and
 * drops the push subscriptions their browsers turned on, so nothing they started outlives them.
 */
export async function sessionsGone(ids: readonly (string | null)[]): Promise<EndedSessions> {
  const gone = ids.filter((id): id is string => id !== null)
  if (gone.length === 0) {
    return { ids: [], push: [] }
  }
  closeSessionHolds(gone)
  return { ids: gone, push: await sessionRows.dropPush(gone) }
}

/** Ends the sessions named, and everything they hold open. */
const endSessions = async (ids: readonly string[]): Promise<EndedSessions> =>
  sessionsGone(await sessionRows.deleteIds(ids))

export const revokeSession = async (id: string): Promise<EndedSessions> => endSessions([id])

/** Ends the local-token sessions an earlier local token started, which can no longer sign in. */
export const endStaleLocalSessions = async (sessionKey: string | null): Promise<EndedSessions> =>
  sessionsGone(await sessionRows.deleteLocalExcept(sessionKey))

/** Ends every live browser session but `keep`, or all of them when it is null. */
export async function revokeOtherSessions(keep: string | null): Promise<EndedSessions> {
  const others = (await liveSessions()).filter((row) => row.id !== keep)
  return endSessions(others.map((row) => row.id))
}

const idleSinceOf = (at: Date, limits: SessionLimits) => new Date(at.getTime() - limits.idleMs).toISOString()

/** Ends every session past its idle or absolute limit, and everything it holds open. */
export const endExpiredSessions = async (at: Date = new Date(), limits: SessionLimits = LIMITS) =>
  sessionsGone(await sessionRows.prune(at.toISOString(), idleSinceOf(at, limits)))

export async function liveSessions(at: Date = new Date(), limits: SessionLimits = LIMITS): Promise<SessionListRow[]> {
  await endExpiredSessions(at, limits)
  return sessionRows.list(at.toISOString(), idleSinceOf(at, limits))
}

/** Tells a fresh install with a public host but no passkey for it how to enroll the first one. */
export async function signInHint(access: PublicAccess | null): Promise<void> {
  if (access === null || (await passkeyRows.countFor(access.hostname)) > 0) {
    return
  }
  const gate = access.cloudflare === null ? 'only a passkey opens it' : 'Cloudflare Access guards it meanwhile'
  process.stdout.write(
    `auth: ${access.hostname} has no passkey yet and ${gate}; run ${setupCodeCommand()} on this host to add one\n`,
  )
}

let enforcedCache: boolean | null = null

/** Whether the public host needs Seti's own sign-in even when Cloudflare Access let a request in. */
export async function authEnforced(): Promise<boolean> {
  enforcedCache ??= (await authSettingsRows.get(new Date().toISOString())).enforced
  return enforcedCache
}

export async function storeEnforced(enforced: boolean): Promise<void> {
  await authSettingsRows.get(new Date().toISOString())
  await authSettingsRows.setEnforced(enforced, new Date().toISOString())
  enforcedCache = enforced
}

const SETUP_CODE_MS = 15 * 60_000
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** 26 base32 characters carry 130 random bits. */
const SETUP_CODE_CHARS = 26

/** A one-time code that lets a browser enroll a passkey without being signed in, for 15 minutes. */
export async function createSetupCode(at: Date = new Date()): Promise<{ code: string; expires_at: string }> {
  const bytes = randomBytes(SETUP_CODE_CHARS)
  const raw = Array.from(bytes, (byte) => CROCKFORD[byte % CROCKFORD.length] ?? '0').join('')
  const expires = new Date(at.getTime() + SETUP_CODE_MS).toISOString()
  await setupCodeRows.insert(hashToken(raw), at.toISOString(), expires)
  const code = raw.match(/.{1,5}/g)?.join('-') ?? raw
  return { code, expires_at: expires }
}

export const setupCodeHash = (code: string) => hashToken(normalizeSetupCode(code))

export const setupCodeValid = async (code: string, at: Date = new Date()) =>
  setupCodeRows.valid(setupCodeHash(code), at.toISOString())

export const consumeSetupCode = async (hash: string, at: Date = new Date()) =>
  setupCodeRows.consume(hash, at.toISOString())
