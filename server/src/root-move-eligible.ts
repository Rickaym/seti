import type { Task } from '@seti/shared'

/**
 * Why an agent is not one a move is proven for, so the sweep, `move-all` and a move by id all
 * leave it where it is; null when it is: a Claude Code agent whose working directory, or an
 * extra folder, lies in the folder or the worktree Seti made for it. In or out of Seti's sandbox
 * alike: an agent outside it keeps the user's home after the move. Docker on or off: its engine's
 * storage moves with its home (root-move-docker.ts).
 */
export function ineligibleReason(task: Task, work: { from: string } | null): string | null {
  if (task.runtime !== 'claude') {
    return `it runs on ${task.runtime}, whose session Seti does not check after a move`
  }
  return work === null
    ? `it works in ${task.cwd}, a folder of yours; set its working directory to a folder of its own first`
    : null
}
