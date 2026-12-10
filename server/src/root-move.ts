import type { Task } from '@seti/shared'
import { audit } from './audit.js'
import { busyReasons, namingProcess } from './busy-dirs.js'
import { engineTarget } from './containers/engine.js'
import { now, tasks } from './db.js'
import { lastUses } from './dreams/idle.js'
import { errorText } from './error-text.js'
import { mainCheckouts, readPointers, repairCheckouts, restorePointers, rewritePointers } from './root-move-git.js'
import { MOVE_QUIET_MS, planRootMove, rewritten, type RootMovePlan } from './root-move-plan.js'
import { runActions, stepAction, type MoveAction, type MoveRun } from './root-move-steps.js'
import { isRunning, sessionState } from './runner.js'
import { forgetStorage } from './storage-overview.js'
import { rootMoves, type MoveLink } from './store/root-moves.js'
import { rootId } from './task-files.js'
import { inLane } from './task-lane.js'
import { stopTaskSandbox } from './task-sandbox.js'

/** How one try to move an agent went. */
export type MoveOutcome =
  { moved: true; plan: RootMovePlan; made: string[] } | { moved: false; reason: string; lasting: boolean }

/** A test's hook before each change of the move; a throw fails the move at that change. */
export type BeforeChange = (index: number, what: string) => void

/** The folders the move renames, which nothing may work in or have changed lately. */
const renamedFolders = (plan: RootMovePlan) => plan.steps.flatMap((step) => (step.kind === 'rename' ? [step.from] : []))

/** Why the agent is in use by Seti now: a turn, background work, an open session or its engine. */
function working(task: Task): string | null {
  const session = sessionState(task.id)
  if (task.status === 'running' || isRunning(task.id)) {
    return 'it is running a turn'
  }
  if (session.background > 0 || session.open) {
    return 'its session is open'
  }
  return engineTarget(task.id) === null ? null : 'its Docker engine runs'
}

/** Why the agent must not move now although its plan holds: it works, or its folders are in use. */
async function liveRefusal(task: Task, plan: RootMovePlan, at: number): Promise<string | null> {
  const busyTask = working(task)
  if (busyTask !== null) {
    return busyTask
  }
  await stopTaskSandbox(task.id)
  const folders = renamedFolders(plan)
  const busy = (await busyReasons(folders)).find((reason) => reason !== null) ?? (await namingProcess(folders))
  if (busy !== null) {
    return busy
  }
  const changed = await lastUses(folders, 'changed', `root move ${task.id}`)
  const recent = folders.find((_, i) => at - (changed[i] ?? at) < MOVE_QUIET_MS)
  return recent === undefined ? null : `${recent} changed in the last day`
}

/** Points the checkouts of the moved working folder at their new paths; undone by restoring them. */
function gitAction(plan: RootMovePlan): MoveAction[] {
  const { work } = plan
  if (work === null) {
    return []
  }
  const make = async () => {
    const mains = await mainCheckouts(work.to)
    if (mains === null) {
      throw new Error(`${work.to} holds too many folders to look through for checkouts`)
    }
    const pointers = await readPointers(mains, work)
    try {
      rewritePointers(pointers, work)
      await repairCheckouts(mains, work.to)
    } catch (e) {
      restorePointers(pointers)
      throw e
    }
    return () => {
      restorePointers(pointers)
    }
  }
  return [{ what: `repaired the git checkouts in ${work.to}`, make }]
}

const linksOf = (plan: RootMovePlan): MoveLink[] =>
  plan.steps.flatMap((step) => (step.kind === 'link' ? [{ path: step.path, target: step.target }] : []))

/** The Files root ids of the agent's extra folders that move, and the ids they have after. */
function movedRootIds(task: Task, plan: RootMovePlan): Map<string, string> {
  const dirs = [...task.dirs, ...task.read_dirs, ...task.repos.map((repo) => repo.dir)]
  return new Map(
    dirs.flatMap((dir) => {
      const to = rewritten(dir, plan.rewrites)
      return to === dir ? [] : [[rootId(dir), rootId(to)] as const]
    }),
  )
}

/** Records the move in one transaction, last, so nothing after it can fail and need undoing. */
function commitAction(task: Task, plan: RootMovePlan, at: string): MoveAction {
  const make = async () => {
    await rootMoves.commit({
      taskId: task.id,
      root: plan.root,
      cwd: plan.cwd,
      at,
      sessionId: plan.sessionId,
      links: linksOf(plan),
      rewrite: (target) => rewritten(target, plan.rewrites),
      rootIds: movedRootIds(task, plan),
    })
    return () => undefined
  }
  return { what: `recorded ${plan.root} as the agent's root`, make }
}

const auditMove = async (
  task: Task,
  kind: Parameters<typeof audit.record>[0]['kind'],
  summary: string,
  detail: object,
) => audit.record({ actor: 'system', kind, subject_type: 'task', subject_id: task.id, summary, detail: { ...detail } })

async function moved(task: Task, plan: RootMovePlan, run: Extract<MoveRun, { ok: true }>): Promise<MoveOutcome> {
  forgetStorage(task.id)
  await auditMove(task, 'task.root_moved', `Moved the folders of task "${task.title}" into its root ${plan.root}`, {
    root: plan.root,
    cwd: plan.cwd,
    previous_cwd: task.cwd,
    session_id: plan.sessionId,
    changes: run.made,
  })
  return { moved: true, plan, made: run.made }
}

async function failed(task: Task, plan: RootMovePlan, run: Extract<MoveRun, { ok: false }>, at: string) {
  const stuck = run.undoFailures.length > 0
  if (stuck) {
    await rootMoves.stuck(task.id, plan.root, at, linksOf(plan))
    process.stderr.write(`root move: task ${task.id} is half moved: ${run.undoFailures.join('; ')}\n`)
  }
  const how = stuck ? 'and could not take every change back' : 'and took every change back'
  await auditMove(task, 'task.root_move_failed', `Moving task "${task.title}" into ${plan.root} failed ${how}`, {
    root: plan.root,
    failed: run.failed,
    error: run.error,
    undone: run.undone,
    undo_failures: run.undoFailures,
  })
  return { moved: false, reason: `${run.failed} failed: ${run.error}`, lasting: stuck } as const
}

async function refused(task: Task, reason: string, lasting: boolean): Promise<MoveOutcome> {
  await auditMove(task, 'task.root_move_refused', `Left task "${task.title}" in its folders: ${reason}`, {
    reason,
    lasting,
  })
  return { moved: false, reason, lasting }
}

async function moveNow(taskId: string, before: BeforeChange | undefined): Promise<MoveOutcome> {
  const task = await tasks.get(taskId)
  if (task?.root !== null) {
    return { moved: false, reason: 'it has a root', lasting: true }
  }
  const at = Date.now()
  const { plan, refusal } = await planRootMove(task, at)
  if (refusal !== null || plan === null) {
    return refused(task, refusal?.reason ?? 'it has no plan', refusal?.lasting ?? true)
  }
  const live = await liveRefusal(task, plan, at)
  if (live !== null) {
    return refused(task, live, false)
  }
  const stamp = now()
  const actions = [...plan.steps.map(stepAction), ...gitAction(plan), commitAction(task, plan, stamp)]
  const run = await runActions(actions, before)
  return run.ok ? moved(task, plan, run) : failed(task, plan, run, stamp)
}

/**
 * Moves an idle agent of the older layout into its own root, once, holding its lane so no turn
 * starts meanwhile: checks everything first and refuses before any change, then makes each change
 * and records it last, taking every change back when one fails. Each move, refusal and failure
 * is audited with paths, never contents.
 */
export async function moveIntoRoot(taskId: string, before?: BeforeChange): Promise<MoveOutcome> {
  return inLane(taskId, async () => moveNow(taskId, before)).catch((e: unknown) => {
    process.stderr.write(`root move: task ${taskId}: ${errorText(e)}\n`)
    return { moved: false, reason: errorText(e), lasting: false } as const
  })
}
