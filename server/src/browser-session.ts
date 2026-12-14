import { currentRequestSource } from './access.js'
import { holdForSession } from './session-holds.js'

/** The browser session asking, passkey or local token; null for a token, Access or a delegate. */
export function currentBrowserSession(): string | null {
  const source = currentRequestSource()
  if (source?.via === 'session') {
    return source.sessionId
  }
  return source?.via === 'local' ? source.sessionId : null
}

/** Ties a long-lived connection to the browser session of the current request. */
export const holdForRequest = (close: () => void): (() => void) => holdForSession(currentBrowserSession(), close)
