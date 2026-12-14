import { audit } from './audit.js'
import { inBackground, onShutdown } from './background.js'
import { endExpiredSessions } from './seti-auth.js'

/** How often expired sessions end, so their streams, terminals and push go within a minute. */
const SWEEP_MS = 60_000

/** Ends the sessions that expired since the last sweep, as a revoke ends them, and audits it. */
async function sweep(): Promise<void> {
  const ended = await endExpiredSessions()
  const count = ended.ids.length
  if (count === 0) {
    return
  }
  await audit.record({
    actor: 'system',
    kind: 'system.sessions_revoked',
    subject_type: 'system',
    summary: `Signed out ${String(count)} ${count === 1 ? 'browser' : 'browsers'} whose session expired`,
    detail: { count, reason: 'expired', push_devices_removed: ended.push },
  })
}

/** Sweeps expired browser sessions until shutdown; returns what stops it sooner. */
export function startSessionSweep(everyMs: number = SWEEP_MS): () => void {
  const timer = setInterval(() => {
    inBackground('session sweep', sweep)
  }, everyMs)
  timer.unref()
  const stop = () => {
    clearInterval(timer)
  }
  onShutdown(async () => {
    stop()
    return Promise.resolve()
  })
  return stop
}
