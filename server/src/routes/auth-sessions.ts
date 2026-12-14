import { authSessionParams, type AuthSessionInfo, type SessionsRevoked } from '@seti/shared'
import { Hono } from 'hono'
import { audit } from '../audit.js'
import { currentBrowserSession } from '../browser-session.js'
import { HttpError, ok, valid } from '../http.js'
import { requireStepUpWhileEnforced } from '../mods/consent-guard.js'
import { liveSessions, revokeOtherSessions, revokeSession } from '../seti-auth.js'
import { announce, pushReach, requestDevice } from '../sign-in-notices.js'
import type { SessionListRow } from '../store/auth.js'

const deviceOf = (row: SessionListRow) => (row.device === '' ? 'Browser' : row.device)

const info = (row: SessionListRow, current: string | null): AuthSessionInfo => ({
  id: row.id,
  method: row.local_key === null ? 'passkey' : 'local',
  passkey_name: row.passkey_name,
  host: row.host,
  device: deviceOf(row),
  ip: row.ip,
  created_at: row.created_at,
  last_seen_at: row.last_seen_at,
  expires_at: row.expires_at,
  current: row.id === current,
})

/**
 * Browser sessions, passkey and local token alike: listed, and ended one by one or all but this.
 * Ending another browser's session needs a fresh passkey check while Require passkey is on, and
 * is announced on every device, so a stolen session cannot sign the owner out unseen.
 */
export const authSessionRoutes = new Hono()
  .get('/', async (c) => {
    const current = currentBrowserSession()
    return ok(
      c,
      (await liveSessions()).map((row) => info(row, current)),
    )
  })
  .delete('/', async (c) => {
    await requireStepUpWhileEnforced()
    const keep = currentBrowserSession()
    const reach = await pushReach()
    const ended = await revokeOtherSessions(keep)
    const count = ended.ids.length
    await audit.record({
      actor: 'user',
      kind: 'system.sessions_revoked',
      subject_type: 'system',
      summary:
        keep === null ? `Signed out every browser (${String(count)})` : `Signed out ${String(count)} other browsers`,
      detail: { count, kept_this_browser: keep !== null, push_devices_removed: ended.push },
    })
    if (count > 0) {
      await announce({
        kind: 'signout',
        title: 'Browsers signed out',
        body: `${String(count)} ${count === 1 ? 'browser was' : 'browsers were'} signed out from ${requestDevice(c)}`,
        sessionId: keep,
        reach,
      })
    }
    return ok(c, { removed: count } satisfies SessionsRevoked)
  })
  .delete('/:id', valid('param', authSessionParams), async (c) => {
    const { id } = c.req.valid('param')
    const current = currentBrowserSession()
    const removed = (await liveSessions()).find((row) => row.id === id)
    if (removed === undefined) {
      throw new HttpError(404, 'No such session')
    }
    if (removed.id !== current) {
      await requireStepUpWhileEnforced()
    }
    const reach = await pushReach()
    const ended = await revokeSession(removed.id)
    if (ended.ids.length === 0) {
      throw new HttpError(404, 'No such session')
    }
    await audit.record({
      actor: 'user',
      kind: 'system.session_revoked',
      subject_type: 'system',
      subject_id: removed.id,
      summary: `Signed out ${deviceOf(removed)} on ${removed.host}`,
      detail: {
        host: removed.host,
        device: removed.device,
        method: removed.local_key === null ? 'passkey' : 'local',
        passkey: removed.passkey_name,
        push_devices_removed: ended.push,
      },
    })
    if (removed.id !== current) {
      await announce({
        kind: 'signout',
        title: 'Browser signed out',
        body: `${deviceOf(removed)} on ${removed.host} was signed out from ${requestDevice(c)}`,
        sessionId: current,
        reach,
      })
    }
    return ok(c, { removed: true })
  })
