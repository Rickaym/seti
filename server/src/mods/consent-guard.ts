import { MOD_PACKAGE_LIMITS, STEP_UP_REFUSAL } from '@seti/shared'
import { currentRequestSource } from '../access.js'
import { HttpError } from '../http.js'
import { authEnforced } from '../seti-auth.js'
import { sessionRows } from '../store/auth.js'

/** The refusal of a step-up action asked with the local token alone while Require passkey is on. */
export const LOCAL_STEP_UP_REFUSAL =
  'While Require passkey is on, do this in Seti signed in with your passkey; the local token alone cannot'

/**
 * Refuses anyone but the user from their own browser session or on this machine: never the EA,
 * an agent, a mod or a paired device. With stepUp, while Require passkey is on, only a browser
 * session with a passkey check from the last five minutes passes; the local token does not, since
 * a program outside the sandbox running as the Seti user can read it.
 */
export async function requireUserConsent({ stepUp }: { stepUp: boolean }, at: Date = new Date()): Promise<void> {
  const source = currentRequestSource()
  if (source?.via !== 'session' && source?.via !== 'local') {
    throw new HttpError(403, 'Only the user does this, signed in to Seti with a passkey or on this machine')
  }
  if (!stepUp || !(await authEnforced())) {
    return
  }
  if (source.via !== 'session') {
    throw new HttpError(403, LOCAL_STEP_UP_REFUSAL)
  }
  const stepped = await sessionRows.steppedUpAt(source.sessionId)
  if (stepped === null || at.getTime() - Date.parse(stepped) > MOD_PACKAGE_LIMITS.stepUpMs) {
    throw new HttpError(403, STEP_UP_REFUSAL)
  }
}
