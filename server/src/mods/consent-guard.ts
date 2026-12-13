import { currentRequestSource } from '../access.js'
import { HttpError } from '../http.js'
import { authEnforced } from '../seti-auth.js'
import { requireSteppedUpSession } from '../step-up-guard.js'

/** The refusal of a step-up action asked with the local token alone while Require passkey is on. */
export const LOCAL_STEP_UP_REFUSAL =
  'While Require passkey is on, do this in Seti signed in with your passkey; the local token alone cannot'

/**
 * Refuses anyone but the user from their own browser session or on this machine: never the EA,
 * an agent, a mod or a paired device. With stepUp, while Require passkey is on, only a browser
 * session with a passkey check from the last five minutes passes: a stolen session alone cannot,
 * and a holder of the local token has to leave a trail in the audit log first.
 */
export async function requireUserConsent({ stepUp }: { stepUp: boolean }, at: Date = new Date()): Promise<void> {
  const source = currentRequestSource()
  if (source?.via !== 'session' && source?.via !== 'local') {
    throw new HttpError(403, 'Only the user does this, signed in to Seti with a passkey or on this machine')
  }
  if (stepUp) {
    await requireStepUpWhileEnforced(at)
  }
}

/**
 * While Require passkey is on, passes only a passkey session with a check from the last five
 * minutes, as consent with stepUp does; a new passkey from `seti setup-code` is the way back in.
 */
export async function requireStepUpWhileEnforced(at: Date = new Date()): Promise<void> {
  if (await authEnforced()) {
    await requireSteppedUpSession(LOCAL_STEP_UP_REFUSAL, at)
  }
}
