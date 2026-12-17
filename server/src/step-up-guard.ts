import { MOD_PACKAGE_LIMITS, STEP_UP_REFUSAL } from '@seti/shared'
import { currentRequestSource } from './access.js'
import { HttpError } from './http.js'
import { sessionRows } from './store/auth.js'

/**
 * Passes only a browser session with a passkey check from the last five minutes, or `maxAgeMs`.
 * Anything else, the local token included, gets `refusal`; a session without a fresh check gets
 * STEP_UP_REFUSAL, which the UI answers with a passkey prompt.
 */
export async function requireSteppedUpSession(
  refusal: string,
  at: Date = new Date(),
  maxAgeMs: number = MOD_PACKAGE_LIMITS.stepUpMs,
): Promise<void> {
  const source = currentRequestSource()
  if (source?.via !== 'session') {
    throw new HttpError(403, refusal)
  }
  const stepped = await sessionRows.steppedUpAt(source.sessionId)
  if (stepped === null || at.getTime() - Date.parse(stepped) > maxAgeMs) {
    throw new HttpError(403, STEP_UP_REFUSAL)
  }
}
