import { deviceLabel, type AuthNotice, type AuthNoticeKind } from '@seti/shared'
import type { Context } from 'hono'
import { audit } from './audit.js'
import { inBackground } from './background.js'
import { currentBrowserSession } from './browser-session.js'
import { pushToEveryDevice } from './notifications.js'
import { oneLineName } from './policy/plain-message.js'
import { endStaleLocalSessions } from './seti-auth.js'
import { signInKey, type SignInWho } from './sign-in-keys.js'
import { noticeRows, seenRows } from './store/auth-notices.js'
import { pushDevices, type PushRecipient } from './store/notifications.js'

/** How long a notice waits for browsers that were away; the audit log keeps the event for good. */
const KEPT_MS = 7 * 24 * 60 * 60 * 1000
/** Where a notice opens: the sign-in settings, with the list of browser sessions. */
const SESSIONS_URL = '/#settings/signin'
/** Access identities this process already checked, so a request costs no query after the first. */
const ACCESS_CHECKED_MAX = 1000
const accessChecked = new Set<string>()

/** A name as a notice quotes it: one line, nothing hidden, and no quote that could end the quote. */
export const quoted = (name: string): string => `"${oneLineName(name, 60).replace(/"/g, "'")}"`

/** The device the request comes from, as Seti names it: browser and system families only. */
export const requestDevice = (c: Context): string => deviceLabel(c.req.header('user-agent') ?? '')

interface Announcement {
  kind: AuthNoticeKind
  title: string
  body: string
  /** The browser session that caused it, which does not show it. */
  sessionId: string | null
  /** The push devices from `pushReach`, taken before a sign-out dropped those of its browsers. */
  reach?: readonly PushRecipient[]
}

/** Every push device now; take it before ending sessions, so their browsers hear the news too. */
export const pushReach = async (): Promise<readonly PushRecipient[]> => pushDevices.targets()

/** Keeps the notice for every other signed-in browser and pushes it to every device. */
export async function announce(notice: Announcement, at: Date = new Date()): Promise<void> {
  const when = at.toISOString()
  await noticeRows.prune(new Date(at.getTime() - KEPT_MS).toISOString())
  await noticeRows.insert({
    at: when,
    kind: notice.kind,
    title: notice.title,
    body: notice.body,
    session_id: notice.sessionId,
  })
  const tag = `signin-${String(at.getTime())}`
  inBackground('sign-in notices', async () =>
    pushToEveryDevice(
      { title: notice.title, body: notice.body, tag, url: SESSIONS_URL, kind: 'signin' },
      'high',
      notice.reach,
    ),
  )
}

/** Remembers a sign-in; true when nobody signed in this way before, on this kind of device. */
export const firstSignIn = async (who: SignInWho, at: Date = new Date()): Promise<boolean> =>
  seenRows.add(signInKey(who), at.toISOString())

/** The notices the asking browser shows: the last week's, without those it caused itself. */
export async function noticesFor(at: Date = new Date()): Promise<AuthNotice[]> {
  const since = new Date(at.getTime() - KEPT_MS).toISOString()
  const rows = await noticeRows.since(since, currentBrowserSession())
  return rows.map(({ id, kind, title, body, at: when }) => ({ id, kind, title, body, at: when }))
}

async function announceAccess(identity: string | null, device: string): Promise<void> {
  if (!(await firstSignIn({ method: 'access', identity }))) {
    return
  }
  const who = identity === null ? 'an identity without an email' : oneLineName(identity)
  await audit.record({
    actor: 'user',
    kind: 'system.access_identity_seen',
    subject_type: 'system',
    summary: `First sign-in through Cloudflare Access as ${who}, on ${device}`,
    detail: { identity, device },
  })
  await announce({
    kind: 'access',
    title: 'New Access sign-in',
    body: `${who} signed in through Cloudflare Access on ${device}`,
    sessionId: null,
  })
}

/** Hears each request Access let in; the first one of an identity is announced and audited. */
export function accessIdentitySeen(c: Context, identity: string | null): void {
  const key = signInKey({ method: 'access', identity })
  if (accessChecked.has(key)) {
    return
  }
  if (accessChecked.size >= ACCESS_CHECKED_MAX) {
    accessChecked.clear()
  }
  accessChecked.add(key)
  const device = requestDevice(c)
  inBackground('sign-in notices', async () => {
    try {
      await announceAccess(identity, device)
    } catch (e) {
      accessChecked.delete(key)
      throw e
    }
  })
}

/** At start: browsers an earlier local token signed in are signed out, since it no longer works. */
export async function endOldTokenSessions(sessionKey: string | null): Promise<void> {
  const ended = await endStaleLocalSessions(sessionKey)
  const count = ended.ids.length
  if (count === 0) {
    return
  }
  await audit.record({
    actor: 'system',
    kind: 'system.sessions_revoked',
    subject_type: 'system',
    summary: `Signed out ${String(count)} ${count === 1 ? 'browser' : 'browsers'} the old local token signed in`,
    detail: { count, reason: 'local_token_changed', push_devices_removed: ended.push },
  })
}
