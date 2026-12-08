import type { Task } from '@seti/shared'
import { sandboxed } from './aws-access.js'
import { errorText } from './error-text.js'
import { endpointHostOf, grantedConnections } from './proxy-grant.js'
import { proxyConnections } from './proxy-owner.js'
import { regrantConnections } from './task-proxy.js'

/**
 * Hands the agent's running proxy, and a sandboxed agent's shells, its connections and endpoint
 * host now, read as its next start reads them, so a connection the user just placed works in the
 * same turn. False when its shells did not take it: it runs unsandboxed, no proxy runs for it or
 * the hand-over failed; then its next turn takes it.
 */
export async function connectionsNow(task: Task): Promise<boolean> {
  if (!task.unsandboxed_proxy && !(await sandboxed(task))) {
    return false
  }
  try {
    const endpointHost = await endpointHostOf(task)
    const live = {
      connections: await grantedConnections(task),
      ...(endpointHost === undefined ? {} : { endpointHost }),
    }
    const handed = await proxyConnections(task.id, live, async () => regrantConnections(task.id, live))
    return handed && (await sandboxed(task))
  } catch (e) {
    const why = errorText(e)
    process.stderr.write(`connections: the running sandbox of ${task.id} keeps its connections: ${why}\n`)
    return false
  }
}
