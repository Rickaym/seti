import type { Task } from '@seti/shared'
import { sandboxPolicy } from './store/sandbox.js'

/**
 * Why an agent is not one a move is proven for, so the sweep, `move-all` and a move by id all
 * leave it where it is; null when it is: a Claude Code agent in Seti's sandbox with Docker off,
 * whose working directory is the work folder Seti made for it.
 */
export async function ineligibleReason(task: Task, work: { from: string } | null): Promise<string | null> {
  if (task.runtime !== 'claude') {
    return `it runs on ${task.runtime}, whose session Seti does not check after a move`
  }
  if (!task.sandbox || !(await sandboxPolicy.get()).enabled) {
    return "it runs without Seti's sandbox, which moves are not proven for"
  }
  if (task.docker) {
    return 'Docker is on, and its containers name the old paths'
  }
  return work === null ? 'it keeps a working directory of its own, which moves are not proven for' : null
}
