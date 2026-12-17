import { setiUpgradeInput } from '@seti/shared'
import { Hono, type MiddlewareHandler } from 'hono'
import { currentRequestSource } from '../access.js'
import { refuseEa } from '../ea-guard.js'
import { fail, HttpError, ok, validJson } from '../http.js'
import { requireStepUpWhileEnforced } from '../mods/consent-guard.js'
import { sameOriginOnly } from '../same-origin.js'
import { requireSteppedUpSession } from '../step-up-guard.js'
import { startUpgrade, upgradeStatus } from '../upgrade/seti-upgrade.js'

const WHAT = 'upgrade Seti'
const REFUSAL = 'Only the user upgrades Seti, in Seti open in their browser; on the host, run seti upgrade'
/** The passkey check must be the one the confirm step asked for, not one made for something else. */
const UPGRADE_STEP_UP_MS = 60_000

/**
 * Passes only the user: a passkey session, or the local token on this machine, whose bare form
 * may read the state but not start an upgrade. The EA, agents, mods, paired devices and Access
 * alone are refused.
 */
const userOnly: MiddlewareHandler = async (c, next) => {
  const source = currentRequestSource()
  if (source?.via === 'ea') {
    return refuseEa(c, WHAT)
  }
  if (source?.via !== 'session' && source?.via !== 'local') {
    return fail(c, 403, 'Forbidden', REFUSAL)
  }
  await next()
  return undefined
}

/** Starting one takes the user's own page: a passkey session, or the page the local token opened. */
function requirePage(): void {
  const source = currentRequestSource()
  if (source?.via !== 'session' && !(source?.via === 'local' && source.sessionId !== null)) {
    throw new HttpError(403, REFUSAL)
  }
}

/**
 * A passkey session confirms with a passkey check made in the last minute, for this upgrade; a
 * page the local token opened passes only while Require passkey is off.
 */
async function confirmedByUser(): Promise<void> {
  if (currentRequestSource()?.via === 'session') {
    await requireSteppedUpSession(REFUSAL, new Date(), UPGRADE_STEP_UP_MS)
  } else {
    await requireStepUpWhileEnforced()
  }
}

/** Update in About: what it would install and how the last run went, and starting one. */
export const setiUpgradeRoutes = new Hono()
  .use('*', userOnly, sameOriginOnly("Upgrades answer only Seti's own page"))
  .get('/', async (c) => ok(c, await upgradeStatus()))
  .post('/', validJson(setiUpgradeInput), async (c) => {
    requirePage()
    await confirmedByUser()
    return ok(c, await startUpgrade(c.req.valid('json').version))
  })
