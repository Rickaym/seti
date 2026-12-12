import { authSessionParams, type AuthSessionInfo, type SessionsRevoked } from '@seti/shared'
import { Hono } from 'hono'
import { audit } from '../audit.js'
import { HttpError, ok, valid } from '../http.js'
import { liveSessions, revokeOtherSessions, revokeSession } from '../seti-auth.js'
import { currentBrowserSession } from '../sign-in-notices.js'
import type { SessionListRow } from '../store/auth.js'

const info = (row: SessionListRow, current: string | null): AuthSessionInfo => ({
  id: row.id,
  method: row.local_key === null ? 'passkey' : 'local',
  passkey_name: row.passkey_name,
  host: row.host,
  device: row.device === '' ? 'Browser' : row.device,
  ip: row.ip,
  created_at: row.created_at,
  last_seen_at: row.last_seen_at,
  expires_at: row.expires_at,
  current: row.id === current,
})

/** Browser sessions, passkey and local token alike: listed, and ended one by one or all but this. */
export const authSessionRoutes = new Hono()
  .get('/', async (c) => {
    const current = currentBrowserSession()
    return ok(
      c,
      (await liveSessions()).map((row) => info(row, current)),
    )
  })
  .delete('/', async (c) => {
    const keep = currentBrowserSession()
    const removed = await revokeOtherSessions(keep)
    await audit.record({
      actor: 'user',
      kind: 'system.sessions_revoked',
      subject_type: 'system',
      summary:
        keep === null
          ? `Signed out every browser (${String(removed)})`
          : `Signed out ${String(removed)} other browsers`,
      detail: { count: removed, kept_this_browser: keep !== null },
    })
    return ok(c, { removed } satisfies SessionsRevoked)
  })
  .delete('/:id', valid('param', authSessionParams), async (c) => {
    const { id } = c.req.valid('param')
    const removed = (await liveSessions()).find((row) => row.id === id)
    if (removed === undefined || !(await revokeSession(removed.id))) {
      throw new HttpError(404, 'No such session')
    }
    await audit.record({
      actor: 'user',
      kind: 'system.session_revoked',
      subject_type: 'system',
      subject_id: removed.id,
      summary: `Signed out ${removed.device === '' ? 'a browser' : removed.device} on ${removed.host}`,
      detail: {
        host: removed.host,
        device: removed.device,
        method: removed.local_key === null ? 'passkey' : 'local',
        passkey: removed.passkey_name,
      },
    })
    return ok(c, { removed: true })
  })
