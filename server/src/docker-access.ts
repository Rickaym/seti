import type { DockerAccess, Task } from '@seti/shared'
import { containersUnavailable } from './containers/prereqs.js'

/** The agent's Docker switch as its access shows it: unsandboxed it follows the user's own reach. */
export async function dockerAccess(task: Pick<Task, 'docker'>, sandboxed: boolean): Promise<DockerAccess> {
  if (!sandboxed) {
    return { on: task.docker, unavailable: 'unsandboxed' }
  }
  return { on: task.docker, unavailable: await containersUnavailable() }
}
