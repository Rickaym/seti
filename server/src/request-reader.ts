import type { PermissionRequest, RequestPlain } from '@seti/shared'
import { fromDelegate } from './ea-guard.js'

const withoutReplying = ({ replying: _replying, ...plain }: RequestPlain): RequestPlain => plain

/**
 * A request as the caller may read it: the EA, an agent or a mod gets it without the message a
 * reply answers, which other people wrote and only the user's own views show.
 */
export function forReader<T extends PermissionRequest>(request: T): T {
  if (request.plain?.replying === undefined || !fromDelegate()) {
    return request
  }
  return { ...request, plain: withoutReplying(request.plain) }
}
