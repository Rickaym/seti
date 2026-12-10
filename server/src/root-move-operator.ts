import type { RootMoveCheck, RootMoveFolder, RootMoveResult, RootUndoResult, Task } from '@seti/shared'
import { busyReasons } from './busy-dirs.js'
import { tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { midMoveReason } from './root-move-guard.js'
import { planRootMove } from './root-move-plan.js'
import { recoverRootMove } from './root-move-recover.js'
import { undoRootMove } from './root-move-undo.js'
import { verifyRootMove, type VerifyCheck } from './root-move-verify.js'
import { moveIntoRoot, renamedFolders, sharedFolderProblem, working } from './root-move.js'
import { freshSize } from './size-cache.js'
import { rootMoves } from './store/root-moves.js'
import { requireTask } from './tasks.js'

const WHAT = "move agents between Seti's folder layouts"

async function sizes(steps: Awaited<ReturnType<typeof planRootMove>>['plan']): Promise<RootMoveFolder[]> {
  const folders: RootMoveFolder[] = []
  for (const step of steps?.steps ?? []) {
    if (step.kind === 'rename') {
      const size = await freshSize(step.from)
      folders.push({ from: step.from, to: step.to, bytes: size.bytes, capped: size.capped })
    }
  }
  return folders
}

/**
 * Where one agent stands for the operator, read without changing anything: moved or undone with
 * its root, else what its move would rename with sizes, or why it waits or is skipped. The day of
 * quiet the sweep waits for does not hold the operator; a turn, an open session or a process in
 * its folders does.
 */
/** Where an agent with a move recorded, or a root, stands; null for one still to move. */
async function recordedCheck(task: Task): Promise<RootMoveCheck | null> {
  const head = { task_id: task.id, title: task.title, cwd: task.cwd, cwd_after: null, folders: [] }
  const row = await rootMoves.get(task.id)
  if (row !== undefined && row.state !== 'moved') {
    const reason = row.state === 'undone' ? null : await midMoveReason(task.id)
    return { ...head, state: row.state, reason, root: row.root }
  }
  return task.root === null ? null : { ...head, state: 'moved', reason: null, root: task.root }
}

async function checkOf(task: Task): Promise<RootMoveCheck> {
  const recorded = await recordedCheck(task)
  if (recorded !== null) {
    return recorded
  }
  const head = { task_id: task.id, title: task.title, cwd: task.cwd }
  const { plan, refusal } = await planRootMove(task)
  const shared = plan === null ? null : await sharedFolderProblem(task, plan)
  if (plan === null || shared !== null) {
    const reason = shared ?? refusal?.reason ?? 'it has no plan'
    return { ...head, state: 'skipped', reason, root: '', cwd_after: null, folders: [] }
  }
  const busy = working(task) ?? (await busyReasons(renamedFolders(plan))).find((reason) => reason !== null) ?? null
  const reason = busy ?? (refusal?.lasting === true ? refusal.reason : null)
  const state = reason === null ? 'ready' : 'waiting'
  return { ...head, state, reason, root: plan.root, cwd_after: plan.cwd, folders: await sizes(plan) }
}

/** The operator's dry run for one agent or every unarchived one; refused to the EA and agents. */
export async function operatorChecks(taskId: string | null): Promise<RootMoveCheck[]> {
  refuseDelegates(WHAT)
  const agents = taskId === null ? await tasks.list() : [await requireTask(taskId)]
  const checks: RootMoveCheck[] = []
  for (const task of agents) {
    checks.push(await checkOf(task))
  }
  return checks
}

/** Moves one agent now, as the operator asks; refused to the EA and agents. */
export async function operatorMove(taskId: string): Promise<RootMoveResult> {
  refuseDelegates(WHAT)
  await requireTask(taskId)
  const outcome = await moveIntoRoot(taskId, { operator: true })
  if (outcome.moved) {
    return { moved: true, reason: null, failed: false, changes: outcome.made }
  }
  return { moved: false, reason: outcome.reason, failed: outcome.failed === true, changes: [] }
}

/** Takes one agent's move back, as the operator asks; refused to the EA and agents. */
export async function operatorUndo(taskId: string): Promise<RootUndoResult> {
  refuseDelegates(WHAT)
  await requireTask(taskId)
  const state = (await rootMoves.get(taskId))?.state
  if (state === 'stuck' || state === 'moving') {
    const undone = await recoverRootMove(taskId)
    return { undone, reason: undone ? null : 'some changes could not be taken back; see the audit log', changes: [] }
  }
  const outcome = await undoRootMove(taskId)
  return outcome.undone
    ? { undone: true, reason: null, changes: outcome.changes }
    : { undone: false, reason: outcome.reason, changes: [] }
}

/** Checks one moved agent without running a turn; refused to the EA and agents. */
export async function operatorVerify(taskId: string): Promise<VerifyCheck[]> {
  refuseDelegates(WHAT)
  await requireTask(taskId)
  return verifyRootMove(taskId)
}
