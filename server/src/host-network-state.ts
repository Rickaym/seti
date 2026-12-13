import { isolationOf, type Task } from '@seti/shared'
import { runsUnsandboxed } from './runtimes/capabilities.js'
import { sandboxPolicy } from './store/sandbox.js'

/** Whether the agent's next process starts in the open sandbox, as `launchPlan` decides it. */
export async function onHostNetwork(task: Task): Promise<boolean> {
  const sandboxOn = (await sandboxPolicy.get()).enabled
  return isolationOf(task, sandboxOn) === 'open' && runsUnsandboxed(task.runtime)
}
