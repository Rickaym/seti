import type { RootMoveCheck, RootMoveFolder, RootMoveResult, RootUndoResult, Task } from '@seti/shared'
import { busyReasons } from './busy-dirs.js'
import { engineTarget } from './containers/engine.js'
import { tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { dockerLines, engineWait, heldReason } from './root-move-docker.js'
import { midMoveReason, movingNow } from './root-move-guard.js'
import { verifiedKinds } from './root-move-kind.js'
import { lostWorktrees } from './root-move-manifest.js'
import { planRootMove, type RootMovePlan } from './root-move-plan.js'
import { recoverRootMove } from './root-move-recover.js'
import { homeFoldersOf, keptFolders, outsidePaths } from './root-move-report.js'
import { undoRootMove } from './root-move-undo.js'
import type { VerifyCheck } from './root-move-verify-sandbox.js'
import { verifyRootMove } from './root-move-verify.js'
import { moveIntoRoot, renamedFolders, sharedFolderProblem, sessionWork } from './root-move.js'
import { freshSize } from './size-cache.js'
import { rootMoves } from './store/root-moves.js'
import { sandboxPolicy } from './store/sandbox.js'
import { inLane } from './task-lane.js'
import { requireTask } from './tasks.js'

const WHAT = "move agents between Seti's folder layouts"

const OUTSIDE =
  "it runs outside the sandbox, so its docker is the user's engine; Seti reads only its own engine's storage"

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

/** What a dry run asks for every agent: detail, and the kinds a verified move vouches for. */
interface Ask {
  detail: boolean
  vouched: ReadonlySet<string>
}

/** The agent's kind of move and whether a verified move of that kind vouches for it. */
const kindOf = (kind: string | null, ask: Ask) => ({ kind, kind_verified: kind !== null && ask.vouched.has(kind) })

/** What the dry run says of the agent's folders beyond its move: kept, lost and still used. */
async function foldersOf(task: Task, plan: RootMovePlan | null, detail: boolean) {
  return {
    shape: plan?.shape ?? null,
    kept_folders: keptFolders(task, plan),
    home_folders: await homeFoldersOf(task),
    outside_paths: detail ? await outsidePaths(task, plan) : null,
    lost_worktrees: detail ? await lostWorktrees(plan ?? { work: null, worktree: null }) : null,
    containers: [...(plan?.sandboxed === false && task.docker ? [OUTSIDE] : []), ...dockerLines(plan?.docker ?? null)],
    held: heldReason(plan?.docker ?? null),
  }
}

/** What every line of the dry run says of the agent, whatever its state. */
async function headOf(task: Task, plan: RootMovePlan | null, ask: Ask) {
  const row = await rootMoves.get(task.id)
  const recorded = row?.record?.kind
  return {
    ...(await foldersOf(task, plan, ask.detail)),
    ...kindOf(plan?.kind ?? (typeof recorded === 'string' ? recorded : null), ask),
    task_id: task.id,
    title: task.title,
    cwd: task.cwd,
    runtime: task.runtime,
    sandboxed: task.sandbox && (await sandboxPolicy.get()).enabled,
    docker: task.docker,
    keeps_cwd: row?.record === undefined || row.record === null ? true : row.record.work === null,
    verified: row?.verified_at !== null && row?.verified_at !== undefined,
    bytes: 0,
    capped: false,
  }
}

/** Where an agent with a move recorded, or a root, stands; null for one still to move. */
async function recordedCheck(task: Task, ask: Ask): Promise<RootMoveCheck | null> {
  const row = await rootMoves.get(task.id)
  if (row === undefined && task.root === null) {
    return null
  }
  const head = { ...(await headOf(task, null, ask)), cwd_after: null, folders: [] }
  if (row?.record !== undefined && row.record !== null) {
    head.shape = row.record.shape ?? 'folder'
  }
  if (row !== undefined && row.state !== 'moved') {
    const reason = row.state === 'undone' ? null : await midMoveReason(task.id)
    return { ...head, state: row.state, reason, root: row.root }
  }
  if (task.root === null) {
    return null
  }
  const size = await freshSize(task.root)
  return { ...head, state: 'moved', reason: null, root: task.root, bytes: size.bytes, capped: size.capped }
}

/** Why the agent waits: it works, a container runs, or with no engine up, its folders are in use. */
async function inUse(task: Task, plan: RootMovePlan): Promise<string | null> {
  const live = sessionWork(task) ?? (await engineWait(task))
  if (live !== null || engineTarget(task.id) !== null) {
    return live
  }
  return (await busyReasons(renamedFolders(plan))).find((reason) => reason !== null) ?? null
}

/**
 * Where one agent stands for the operator, read without changing anything: moved or undone with
 * its root, else what its move would rename with sizes, or why it waits or is skipped. The day of
 * quiet the sweep waits for does not hold the operator; a turn, an open session, a container that
 * runs or a process in its folders does. An idle Docker engine, which the move stops, does not.
 */
async function checkOf(task: Task, ask: Ask): Promise<RootMoveCheck> {
  const recorded = await recordedCheck(task, ask)
  if (recorded !== null) {
    return recorded
  }
  const { plan, refusal } = await planRootMove(task)
  const head = await headOf(task, plan, ask)
  const shared = plan === null ? null : await sharedFolderProblem(task, plan)
  if (plan === null || shared !== null) {
    const reason = shared ?? refusal?.reason ?? 'it has no plan'
    return { ...head, state: 'skipped', reason, root: '', cwd_after: null, folders: [] }
  }
  const reason = (await inUse(task, plan)) ?? (refusal?.lasting === true ? refusal.reason : null)
  const folders = await sizes(plan)
  return {
    ...head,
    keeps_cwd: plan.work === null,
    state: reason === null ? 'ready' : 'waiting',
    reason,
    root: plan.root,
    cwd_after: plan.cwd,
    folders,
    bytes: folders.reduce((sum, folder) => sum + folder.bytes, 0),
    capped: folders.some((folder) => folder.capped),
  }
}

/**
 * The operator's dry run for one agent or every unarchived one; refused to the EA and agents.
 * With `detail` it also reads the working directories the agents' recent sessions recorded.
 */
export async function operatorChecks(taskId: string | null, detail = false): Promise<RootMoveCheck[]> {
  refuseDelegates(WHAT)
  const agents = taskId === null ? await tasks.list() : [await requireTask(taskId)]
  const ask = { detail, vouched: verifiedKinds(await rootMoves.all()) }
  const checks: RootMoveCheck[] = []
  for (const task of agents) {
    checks.push(await checkOf(task, ask))
  }
  return checks
}

/**
 * Moves one agent now, as the operator asks; refused to the EA and agents. The move runs to its
 * end on the server even when the client goes away, holding the agent's lane. With
 * `recreateContainers` the operator accepts that containers of its own engine need making again.
 */
export async function operatorMove(taskId: string, recreateContainers = false): Promise<RootMoveResult> {
  refuseDelegates(WHAT)
  await requireTask(taskId)
  const outcome = await moveIntoRoot(taskId, { operator: true, recreateContainers })
  if (outcome.moved) {
    return { moved: true, reason: null, failed: false, changes: outcome.made }
  }
  return { moved: false, reason: outcome.reason, failed: outcome.failed === true, changes: [] }
}

/** Takes back a move done, or one left half done, inside the agent's lane. */
async function undoInLane(taskId: string): Promise<RootUndoResult> {
  const state = (await rootMoves.get(taskId))?.state
  if (state === 'stuck' || state === 'moving' || state === 'undoing') {
    const undone = await recoverRootMove(taskId)
    return { undone, reason: undone ? null : 'some changes could not be taken back; see the audit log', changes: [] }
  }
  const outcome = await undoRootMove(taskId)
  return outcome.undone
    ? { undone: true, reason: null, changes: outcome.changes }
    : { undone: false, reason: outcome.reason, changes: [] }
}

/**
 * Takes one agent's move back, as the operator asks; refused to the EA and agents, and refused
 * while a move or an undo of the agent runs, which it never races.
 */
export async function operatorUndo(taskId: string): Promise<RootUndoResult> {
  refuseDelegates(WHAT)
  await requireTask(taskId)
  if (movingNow(taskId)) {
    return { undone: false, reason: 'a move or an undo of this agent is running; try again when it ends', changes: [] }
  }
  return inLane(taskId, async () => undoInLane(taskId))
}

/** Checks one moved agent without running a turn; refused to the EA and agents. */
export async function operatorVerify(taskId: string): Promise<VerifyCheck[]> {
  refuseDelegates(WHAT)
  await requireTask(taskId)
  return verifyRootMove(taskId)
}
