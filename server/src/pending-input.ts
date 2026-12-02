import type { PermissionRequest } from '@seti/shared'
import { waitingInput } from './permission-requests.js'

/** The full input of a waiting call, else the input the request stored when it still parses. */
export function pendingInput(request: PermissionRequest): Record<string, unknown> {
  const waiting = waitingInput(request.id)
  if (Object.keys(waiting).length > 0) {
    return waiting
  }
  try {
    const stored: unknown = JSON.parse(request.input)
    return typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
