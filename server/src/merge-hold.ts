import type { Task } from '@seti/shared'
import { agentTokenStamp } from './github-token.js'
import type { LaunchPlan } from './launch-plan.js'

/** Whether each agent's latest process started with its GitHub traffic behind the write hold. */
const started = new Map<string, boolean>()

/** Whether a launch hands the agent GitHub's placeholder behind Seti's proxy, which swaps it. */
const heldBy = (launch: Pick<LaunchPlan, 'sandbox' | 'hostProxy'>) =>
  launch.sandbox === null ? launch.hostProxy?.github === true : launch.sandbox.github

/** Records how the agent's process about to start reaches GitHub, which its rules then follow. */
export function noteMergeHold(taskId: string, launch: Pick<LaunchPlan, 'sandbox' | 'hostProxy'>): void {
  started.set(taskId, heldBy(launch))
}

/**
 * Whether the GitHub write hold sees the agent's merges, so `gh pr merge` need not ask at the
 * shell as well: its process started with GitHub's placeholder behind Seti's proxy and the agent
 * still runs that way. A process started before the proxy or the token, or before Seti itself
 * restarted, keeps asking at the shell until it starts again.
 */
export async function mergeHoldOn(task: Pick<Task, 'id' | 'profile_id' | 'unsandboxed_proxy'>, sandboxed: boolean) {
  if (started.get(task.id) !== true || !(sandboxed || task.unsandboxed_proxy)) {
    return false
  }
  return (await agentTokenStamp(task.profile_id)) !== null
}
