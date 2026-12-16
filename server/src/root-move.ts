import path from 'node:path'
import type { AuditActor, RootMoveStep, Task } from '@seti/shared'
import { audit } from './audit.js'
import { busyReasons, namingProcess } from './busy-dirs.js'
import { CLAUDE_HOME } from './config.js'
import { engineTarget } from './containers/engine.js'
import { now, tasks } from './db.js'
import { errorText } from './error-text.js'
import { usedDirs } from './owned-dirs.js'
import { within } from './path-within.js'
import { recreateRefusal, settleEngine, toRecreate } from './root-move-docker.js'
import { mainCheckouts, readPointers, repairCheckouts, restorePointers, rewritePointers } from './root-move-git.js'
import { whileMoving } from './root-move-guard.js'
import { lostBefore, writeManifest, type Manifest } from './root-move-manifest.js'
import { MOVE_QUIET_MS, planRootMove, rewritten, type RootMovePlan } from './root-move-plan.js'
import { PartialFailure, runActions, stepAction, type MoveAction, type MoveRun } from './root-move-steps.js'
import { repairWorktree, worktreePointers } from './root-move-worktree.js'
import { isRunning, sessionState } from './runner.js'
import { forgetStorage } from './storage-overview.js'
import { rootMoves, type MoveLink, type MoveRecord } from './store/root-moves.js'
import { shareRows } from './store/shares.js'
import { taskLocation } from './store/task-location.js'
import { lastUses } from './sweeps/uses.js'
import { rootId } from './task-files.js'
import { inLane } from './task-lane.js'
import { stopTaskSandbox } from './task-sandbox.js'

/** How one try to move an agent went. */
export type MoveOutcome =
  | { moved: true; plan: RootMovePlan; made: string[] }
  | { moved: false; reason: string; lasting: boolean; failed?: true }

/** A test's hook before each change of the move; a throw fails the move at that change. */
type BeforeChange = (index: number, what: string) => void | Promise<void>

/**
 * Who moves the agent: the nightly sweep, which waits for a quiet day, or the operator, who
 * moves an idle agent at once; `before` is a test's hook.
 */
export interface MoveOptions {
  operator?: boolean
  before?: BeforeChange
  /** The operator moves it although containers of its own Docker engine need recreating after. */
  recreateContainers?: boolean
}

const PROJECTS = path.join(CLAUDE_HOME, 'projects')

/** The folders the move renames, which nothing may work in or have changed lately. */
export const renamedFolders = (plan: Pick<RootMovePlan, 'steps'>) =>
  plan.steps.flatMap((step) => (step.kind === 'rename' ? [step.from] : []))

/** Why the agent works now: a turn, background work or an open session. */
export function sessionWork(task: Task): string | null {
  const session = sessionState(task.id)
  if (task.status === 'running' || isRunning(task.id)) {
    return 'it is running a turn'
  }
  return session.background > 0 || session.open ? 'its session is open' : null
}

/** Why the agent is in use by Seti now: a turn, background work, an open session or its engine. */
export function working(task: Task): string | null {
  return sessionWork(task) ?? (engineTarget(task.id) === null ? null : 'its Docker engine runs')
}

/** The first process that works in one of the folders or names one on its command line. */
export async function folderUser(folders: readonly string[]): Promise<string | null> {
  return (await busyReasons(folders)).find((reason) => reason !== null) ?? (await namingProcess(folders))
}

/** Why the agent must not move now although its plan holds: it works, or its folders are in use. */
async function liveRefusal(task: Task, plan: RootMovePlan, at: number, operator: boolean): Promise<string | null> {
  const busyTask = sessionWork(task) ?? (await settleEngine(task))
  if (busyTask !== null) {
    return busyTask
  }
  await stopTaskSandbox(task.id)
  const folders = renamedFolders(plan)
  const busy = await folderUser(folders)
  if (busy !== null || operator) {
    return busy
  }
  const changed = await lastUses(folders, 'changed', `root move ${task.id}`)
  const recent = folders.find((_, i) => at - (changed[i] ?? at) < MOVE_QUIET_MS)
  return recent === undefined ? null : `${recent} changed in the last day`
}

/** The git pointer files the move rewrote, kept for the record an undo reads. */
interface Kept {
  pointers: MoveRecord['pointers']
}

/** Writes the pointer files back, every one tried; throws naming those it could not. */
function restoreAll(pointers: MoveRecord['pointers'], plan: RootMovePlan): void {
  const left = restorePointers(pointers, plan)
  if (left.length > 0) {
    throw new Error(`could not write back ${left.join(', ')}`)
  }
}

/**
 * Points the checkouts of the moved working folder at their new paths, and a moved worktree's
 * repository at the worktree's new place, after recording what the pointer files held; undone by
 * writing them back. A moved worktree's record is rewritten only by `git worktree repair` in the
 * jail; Seti writes a pointer file itself only as a plain file in the root. A worktree git had
 * lost before the move may stay lost; it is never pruned. A failure after a partial rewrite that
 * cannot be written back is reported as left over, so the move is marked stuck.
 */
function gitAction(taskId: string, plan: RootMovePlan, kept: Kept, manifest: Manifest): MoveAction[] {
  const { work } = plan
  if (work === null) {
    return []
  }
  const already = new Set(manifest.checkouts.flatMap((checkout) => lostBefore(checkout, work)))
  const make = async () => {
    const mains = await mainCheckouts(work.to)
    if (mains === null) {
      throw new Error(`${work.to} holds too many folders to look through for checkouts`)
    }
    const own = plan.worktree === null ? [] : worktreePointers(plan.worktree, work, plan.root)
    const checkouts = await readPointers(mains, work, plan.root)
    const pointers = [...own, ...checkouts]
    await rootMoves.notePointers(taskId, pointers)
    try {
      rewritePointers(checkouts, work, plan.root)
      if (plan.worktree !== null) {
        await repairWorktree(work)
      }
      await repairCheckouts(mains, work.to, already)
    } catch (e) {
      throw new PartialFailure(errorText(e), restorePointers(pointers, plan))
    }
    kept.pointers.push(...pointers)
    return () => {
      restoreAll(pointers, plan)
    }
  }
  const what = plan.worktree === null ? `repaired the git checkouts in ${work.to}` : `repaired the worktree ${work.to}`
  return [{ what, make }]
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
function commitAction(task: Task, plan: RootMovePlan, at: string, kept: Kept): MoveAction {
  const make = async () => {
    await rootMoves.commit({
      taskId: task.id,
      root: plan.root,
      cwd: plan.cwd,
      at,
      sessionId: plan.sessionId,
      path: (target) => rewritten(target, plan.rewrites),
      rootIds: movedRootIds(task, plan),
      pointers: kept.pointers,
    })
    return () => undefined
  }
  return { what: `recorded ${plan.root} as the agent's root`, make }
}

type AuditKind = Parameters<typeof audit.record>[0]['kind']

/** Audits one event of a move as its actor, with paths and reasons, never contents. */
export const auditMove = async (
  task: Task,
  actor: AuditActor,
  what: { kind: AuditKind; summary: string; detail: object },
) =>
  audit.record({
    actor,
    kind: what.kind,
    subject_type: 'task',
    subject_id: task.id,
    summary: what.summary,
    detail: { ...what.detail },
  })

async function moved(task: Task, plan: RootMovePlan, run: Extract<MoveRun, { ok: true }>, actor: AuditActor) {
  forgetStorage(task.id)
  await auditMove(task, actor, {
    kind: 'task.root_moved',
    summary: `Moved the folders of task "${task.title}" into its root ${plan.root}`,
    detail: {
      root: plan.root,
      cwd: plan.cwd,
      previous_cwd: task.cwd,
      session_id: plan.sessionId,
      changes: run.made,
      containers_to_recreate: toRecreate(plan.docker).map((item) => item.id),
      engine_records_unreadable: plan.docker?.unreadable ?? 0,
    },
  })
  return { moved: true, plan, made: run.made } as const
}

async function failed(task: Task, plan: RootMovePlan, run: Extract<MoveRun, { ok: false }>, how: Started) {
  const { actor } = how
  const stuck = run.undoFailures.length > 0
  if (stuck) {
    await rootMoves.stuck(task.id)
    process.stderr.write(`root move: task ${task.id} is half moved: ${run.undoFailures.join('; ')}\n`)
  } else {
    await rootMoves.abandon(task.id, how.wasUndone)
  }
  const words = stuck ? 'and could not take every change back' : 'and took every change back'
  await auditMove(task, actor, {
    kind: 'task.root_move_failed',
    summary: `Moving task "${task.title}" into ${plan.root} failed ${words}`,
    detail: {
      root: plan.root,
      failed: run.failed,
      error: run.error,
      undone: run.undone,
      undo_failures: run.undoFailures,
    },
  })
  return { moved: false, reason: `${run.failed} failed: ${run.error}`, lasting: stuck, failed: true } as const
}

async function refused(task: Task, actor: AuditActor, refusal: { reason: string; lasting: boolean }) {
  await auditMove(task, actor, {
    kind: 'task.root_move_refused',
    summary: `Left task "${task.title}" in its folders: ${refusal.reason}`,
    detail: refusal,
  })
  return { moved: false, ...refusal } as const
}

async function moveNow(taskId: string, options: MoveOptions): Promise<MoveOutcome> {
  const task = await tasks.get(taskId)
  if (task?.root !== null) {
    return { moved: false, reason: 'it has a root', lasting: true }
  }
  const operator = options.operator === true
  const actor: AuditActor = operator ? 'user' : 'system'
  const at = Date.now()
  const { plan, refusal } = await planRootMove(task, at)
  if (plan === null || (refusal !== null && (refusal.lasting || !operator))) {
    return refused(task, actor, refusal ?? { reason: 'it has no plan', lasting: true })
  }
  const shared =
    (await sharedFolderProblem(task, plan)) ??
    recreateRefusal(task.id, plan.docker, options.recreateContainers === true)
  if (shared !== null) {
    return refused(task, actor, { reason: shared, lasting: true })
  }
  const live = await liveRefusal(task, plan, at, operator)
  if (live !== null) {
    return refused(task, actor, { reason: live, lasting: false })
  }
  const manifest = await writeManifest(task, plan)
  const { wasUndone } = await rootMoves.begin({
    taskId: task.id,
    root: plan.root,
    at: now(),
    links: linksOf(plan),
    record: startRecord(task, plan),
  })
  const kept: Kept = { pointers: [] }
  const project = (step: RootMoveStep) => step.kind === 'rename' && within(step.from, PROJECTS)
  const actions = [
    ...plan.steps.filter((step) => !project(step)).map(stepAction),
    ...gitAction(task.id, plan, kept, manifest),
    ...plan.steps.filter(project).map(stepAction),
    commitAction(task, plan, now(), kept),
  ]
  const run = await runActions(actions, options.before)
  return run.ok ? moved(task, plan, run, actor) : failed(task, plan, run, { actor, wasUndone })
}

/** How a move started: who asked, and whether the agent's last move had been taken back. */
interface Started {
  actor: AuditActor
  wasUndone: boolean
}

/** The record a move starts with: its steps in the order they run, and no rows rewritten yet. */
function startRecord(task: Task, plan: RootMovePlan): MoveRecord {
  const project = (step: RootMoveStep) => step.kind === 'rename' && within(step.from, PROJECTS)
  return {
    steps: [...plan.steps.filter((step) => !project(step)), ...plan.steps.filter(project)],
    work: plan.work,
    shape: plan.shape,
    worktree: plan.worktree,
    sandboxed: plan.sandboxed,
    kind: plan.kind,
    docker: plan.docker,
    pointers: [],
    cwd: { from: task.cwd, to: plan.cwd },
    dirs: [],
    repos: [],
    shares: [],
    sweep: [],
    watch: [],
    trash: [],
  }
}

/**
 * Why another agent's folders or shares stop the move: one that is not archived works in or was
 * given a folder the move renames, has a worktree of a repository in one, or shares a file in
 * one. They would be left to symlinks.
 */
export async function sharedFolderProblem(task: Task, plan: RootMovePlan): Promise<string | null> {
  const folders = renamedFolders(plan)
  const inside = (dir: string) => folders.some((folder) => within(dir, folder))
  for (const other of await tasks.listAll()) {
    const used =
      other.id === task.id || other.archived_at !== null
        ? undefined
        : [...usedDirs(other), ...other.read_dirs].find(inside)
    if (used !== undefined) {
      return `agent "${other.title}" uses ${used}`
    }
  }
  const tree = (await taskLocation.liveWorktreeRecords()).find(
    (row) => row.task_id !== task.id && inside(row.repo_path),
  )
  if (tree !== undefined) {
    return `agent "${tree.title}" works in a worktree of ${tree.repo_path}`
  }
  const share = (await shareRows.list()).find((row) => row.task_id !== task.id && inside(row.real_path))
  return share === undefined ? null : `a share of agent "${share.task_title}" reads ${share.real_path}`
}

/**
 * Moves an idle agent of the older layout into its own root, once, holding its lane so no turn
 * starts meanwhile: checks everything first and refuses before any change, writes a manifest of
 * the old layout, then makes each change and records it last, taking every change back when one
 * fails. Each move, refusal and failure is audited with paths, never contents.
 */
export async function moveIntoRoot(taskId: string, options: MoveOptions = {}): Promise<MoveOutcome> {
  return inLane(taskId, async () => whileMoving(taskId, async () => moveNow(taskId, options))).catch((e: unknown) => {
    process.stderr.write(`root move: task ${taskId}: ${errorText(e)}\n`)
    return { moved: false, reason: errorText(e), lasting: false, failed: true } as const
  })
}
