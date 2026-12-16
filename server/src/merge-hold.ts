import type { LaunchPlan } from './launch-plan.js'

/** Whether each agent's latest process started sandboxed with GitHub's placeholder. */
const started = new Map<string, boolean>()

/** Records how the agent's process about to start reaches GitHub, which its rules then follow. */
export function noteMergeHold(taskId: string, launch: Pick<LaunchPlan, 'sandbox'>): void {
  started.set(taskId, launch.sandbox?.github === true)
}

/**
 * Whether the GitHub write hold sees every merge the agent sends, so `gh pr merge` need not ask
 * at the shell as well: its process started in the sandbox with GitHub's placeholder, whose only
 * way out is Seti's proxy, and it still runs there on the sandbox's own network. Outside the
 * sandbox the proxy is cooperation, not containment, and on Host network a git hook `gh pr merge
 * -d` runs would reach the host's network unasked, so the shell keeps asking there; so does a
 * process started before Seti restarted.
 */
export const mergeHoldOn = (taskId: string, closed: boolean): boolean => started.get(taskId) === true && closed
