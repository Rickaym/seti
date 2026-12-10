import fs from 'node:fs'
import path from 'node:path'
import type { RootMoveStep, Task } from '@seti/shared'
import { tasks } from './db.js'
import { errorText } from './error-text.js'
import { makeOwnedDir, removeEmptyDir, removeLink, sandboxDirOf } from './owned-dirs.js'
import { backOf } from './root-move-back.js'
import { whileMoving } from './root-move-guard.js'
import { runActions, type MoveAction } from './root-move-steps.js'
import { auditMove, folderUser, working } from './root-move.js'
import { forgetStorage } from './storage-overview.js'
import { rootMoves, type MoveRecord, type RootMoveRow } from './store/root-moves.js'
import { inLane } from './task-lane.js'
import { stopTaskSandbox } from './task-sandbox.js'

/** How one try to take a move back went. */
export type UndoOutcome = { undone: true; changes: string[] } | { undone: false; reason: string }

const lstat = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false })

/** The names the move put directly in a folder it made, which may be there for an undo. */
function placedIn(dir: string, steps: readonly RootMoveStep[]): Set<string> {
  const placed = steps.flatMap((step) => {
    if (step.kind === 'link') {
      return []
    }
    const at = step.kind === 'rename' ? step.to : step.path
    return path.dirname(at) === dir ? [path.basename(at)] : []
  })
  return new Set(placed)
}

/**
 * Why a folder the move made cannot go back to not existing: something besides what the move put
 * there lies in it, such as files an agent wrote into a folder made empty for it.
 */
async function strayIn(steps: readonly RootMoveStep[]): Promise<string | null> {
  for (const step of steps) {
    if (step.kind === 'root' || step.kind === 'mkdir') {
      const allowed = placedIn(step.path, steps)
      const names = lstat(step.path)?.isDirectory() === true ? await fs.promises.readdir(step.path) : []
      const stray = names.find((name) => !allowed.has(name))
      if (stray !== undefined) {
        return `${path.join(step.path, stray)} is not from the move`
      }
    }
  }
  return null
}

/** Names directly in the root that are the root's own folders, never sandbox state. */
const ROOT_OWN = new Set(['rw', 'files', 'secrets'])

/**
 * The sandbox state a start of the moved agent's sandbox wrote beside `rw/` (such as plugin
 * data or the ssh agent's folder), as renames back into the old sandbox folder, where the older
 * layout keeps that state; a problem when there is nowhere to put one.
 */
async function stateBack(task: Task, record: MoveRecord): Promise<{ steps: RootMoveStep[]; problem: string | null }> {
  const root = task.root
  if (root === null || !record.steps.some((step) => step.kind === 'root')) {
    return { steps: [], problem: null }
  }
  const placed = placedIn(root, record.steps)
  const extra = (await fs.promises.readdir(root)).filter((name) => !placed.has(name))
  const sandbox = sandboxDirOf(task.id)
  const steps: RootMoveStep[] = []
  for (const name of extra) {
    const from = path.join(sandbox, name)
    if (ROOT_OWN.has(name) || lstat(sandbox)?.isDirectory() !== true || lstat(from) !== undefined) {
      return { steps: [], problem: `${path.join(root, name)} is not from the move` }
    }
    steps.push({ kind: 'rename', from, to: path.join(root, name) })
  }
  return { steps, problem: null }
}

/** Why the move of this agent cannot be taken back now, or null when it can. */
async function undoRefusal(task: Task, record: MoveRecord): Promise<string | null> {
  if (task.archived_at !== null) {
    return 'it is archived, which removed its links'
  }
  if (task.cwd !== record.cwd.to) {
    return `its working directory changed since the move, to ${task.cwd}`
  }
  const busy = working(task)
  if (busy !== null) {
    return busy
  }
  await stopTaskSandbox(task.id)
  const targets = record.steps.flatMap((step) => (step.kind === 'rename' ? [step.to] : []))
  return (await folderUser(targets)) ?? (await strayIn(record.steps))
}

function renamedBack(from: string, to: string): () => void {
  if (lstat(from) !== undefined) {
    throw new Error(`${from} exists`)
  }
  fs.renameSync(to, from)
  return () => {
    fs.renameSync(from, to)
  }
}

function unlinked(link: string, target: string): () => void {
  const problem = removeLink(link, target)
  if (problem !== null) {
    throw new Error(problem)
  }
  return () => {
    fs.symlinkSync(target, link)
  }
}

function unmade(dir: string): () => void {
  removeEmptyDir(dir)
  return () => {
    fs.mkdirSync(dir, { mode: 0o700 })
  }
}

function unmadeRoot(root: string): () => void {
  removeEmptyDir(root)
  return () => {
    makeOwnedDir('agents', path.basename(root))
  }
}

/** The change that takes one step of the move back, last step first. */
function backAction(step: RootMoveStep): MoveAction {
  switch (step.kind) {
    case 'root':
      return { what: `removed ${step.path}`, make: () => unmadeRoot(step.path) }
    case 'mkdir':
      return { what: `removed ${step.path}`, make: () => unmade(step.path) }
    case 'rename':
      return { what: `moved ${step.to} back to ${step.from}`, make: () => renamedBack(step.from, step.to) }
    case 'link':
      return { what: `removed the link ${step.path}`, make: () => unlinked(step.path, step.target) }
  }
}

/** Writes the git pointer files back as they were before the move, while they are in the root. */
function pointersAction(record: MoveRecord): MoveAction[] {
  if (record.pointers.length === 0) {
    return []
  }
  const make = () => {
    const now = record.pointers.map(({ file }) => ({ file, text: fs.readFileSync(file, 'utf8') }))
    for (const { file, before } of record.pointers) {
      fs.writeFileSync(file, before)
    }
    return () => {
      for (const { file, text } of now) {
        fs.writeFileSync(file, text)
      }
    }
  }
  return [{ what: 'wrote the git pointer files back', make }]
}

/** The agent and the record of its done move, or null when it has none to take back. */
async function movedAgent(taskId: string): Promise<{ task: Task; row: RootMoveRow; record: MoveRecord } | null> {
  const task = await tasks.get(taskId)
  const row = await rootMoves.get(taskId)
  if (task === undefined || task.root === null || row?.state !== 'moved' || row.record === null) {
    return null
  }
  return { task, row, record: row.record }
}

async function undoNow(taskId: string, before: ((index: number, what: string) => void | Promise<void>) | undefined) {
  const found = await movedAgent(taskId)
  if (found === null) {
    return { undone: false, reason: 'it has no move to take back' } as const
  }
  const { task, row } = found
  const state = await stateBack(task, found.record)
  const record = { ...found.record, steps: [...found.record.steps, ...state.steps] }
  const refusal = state.problem ?? (await undoRefusal(task, record))
  if (refusal !== null) {
    await auditMove(task, 'user', {
      kind: 'task.root_move_refused',
      summary: `Left task "${task.title}" in its root: ${refusal}`,
      detail: { reason: refusal, undo: true },
    })
    return { undone: false, reason: refusal } as const
  }
  const database: MoveAction = {
    what: 'restored the agent in the database',
    make: async () => {
      await rootMoves.undo(task.id, record, backOf(task, record))
      return () => undefined
    },
  }
  if (!(await rootMoves.undoing(task.id, record))) {
    return { undone: false, reason: 'it has no move to take back' } as const
  }
  const actions = [...pointersAction(record), ...record.steps.toReversed().map(backAction), database]
  const run = await runActions(actions, before)
  forgetStorage(task.id)
  if (!run.ok) {
    await (run.undoFailures.length > 0 ? rootMoves.stuck(task.id) : rootMoves.stillMoved(task.id))
  }
  const detail = run.ok ? { root: row.root, changes: run.made } : { root: row.root, ...run }
  await auditMove(task, 'user', {
    kind: run.ok ? 'task.root_move_undone' : 'task.root_move_failed',
    summary: run.ok
      ? `Took the move of task "${task.title}" back to its old folders`
      : `Taking the move of task "${task.title}" back failed`,
    detail,
  })
  return run.ok ? ({ undone: true, changes: run.made } as const) : ({ undone: false, reason: run.error } as const)
}

/**
 * Takes an agent's move back to its old layout, as the operator asks, holding its lane: the git
 * pointers written back, each step reversed, last first (the links removed, the folders renamed
 * back, the folders the move made removed), then the rows restored in one transaction. Refused
 * for an archived agent, one that runs or whose folders are in use, one whose working directory
 * changed, and one whose root holds anything the move did not put there.
 */
export async function undoRootMove(
  taskId: string,
  before?: (index: number, what: string) => void | Promise<void>,
): Promise<UndoOutcome> {
  return inLane(taskId, async () => whileMoving(taskId, async () => undoNow(taskId, before))).catch((e: unknown) => ({
    undone: false,
    reason: errorText(e),
  }))
}
