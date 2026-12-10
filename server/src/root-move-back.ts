import type { Task } from '@seti/shared'
import { rewritten } from './root-move-plan.js'
import type { MoveRecord, Rewrite } from './store/root-move-rows.js'
import { rootId } from './task-files.js'

/**
 * How every stored path of the agent goes back from its root to the older layout: each renamed
 * folder's new place to its old one, for rows the move rewrote and rows written since alike, and
 * the Files root ids of its extra folders with them.
 */
export function backOf(task: Pick<Task, 'dirs' | 'read_dirs' | 'repos'>, record: MoveRecord): Omit<Rewrite, 'taskId'> {
  const moves = record.steps
    .flatMap((step) => (step.kind === 'rename' ? [{ from: step.to, to: step.from }] : []))
    .toSorted((a, b) => b.from.length - a.from.length)
  const back = (target: string) => rewritten(target, moves)
  const dirs = [...task.dirs, ...task.read_dirs, ...task.repos.map((repo) => repo.dir)]
  const rootIds = new Map(
    dirs.flatMap((dir) => {
      const to = back(dir)
      return to === dir ? [] : [[rootId(dir), rootId(to)] as const]
    }),
  )
  return { path: back, rootIds }
}
