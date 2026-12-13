import type { DockerAccess, Task } from '@seti/shared'
import { agentPaths } from './agent-paths.js'
import { stoppedFor } from './containers/budget.js'
import { containersUnavailable, engineHost } from './containers/prereqs.js'
import { sliceHolders } from './containers/slices.js'

/**
 * The agent's Docker switch as its access shows it: unsandboxed it follows the user's own reach;
 * on Host network it has none, since the engine needs the sandbox's own network; sandboxed it
 * names what keeps its engine from running here, such as other agents holding every id slice
 * this host has, or a stop for the disk budget.
 */
export async function dockerAccess(
  task: Pick<Task, 'id' | 'docker' | 'root' | 'host_network'>,
  sandboxed: boolean,
): Promise<DockerAccess> {
  const none = { on: task.docker, holders: [], stopped: null }
  if (!sandboxed) {
    return { ...none, unavailable: 'unsandboxed' }
  }
  if (task.host_network) {
    return { ...none, unavailable: 'host_network' }
  }
  const unavailable = await containersUnavailable()
  const { host } = engineHost()
  if (unavailable !== null || host === null) {
    return { ...none, unavailable }
  }
  const holders = sliceHolders(host, task.id)
  const stopped = task.docker ? stoppedFor(agentPaths(task).state) : null
  return { ...none, unavailable: holders.length > 0 ? 'in_use' : null, holders, stopped }
}
