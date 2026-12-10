import fs from 'node:fs'
import path from 'node:path'
import type { RootMoveStep, Task } from '@seti/shared'
import { tasks } from './db.js'
import { errorText } from './error-text.js'
import { removeEmptyDir, removeLink } from './owned-dirs.js'
import { within } from './path-within.js'
import { backOf } from './root-move-back.js'
import { clearMoveStall, showMoveStall, whileMoving } from './root-move-guard.js'
import { auditMove } from './root-move.js'
import { rootMoves, type MoveRecord, type RootMoveRow } from './store/root-moves.js'
import { inLane } from './task-lane.js'

const lstat = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false })

/** Takes one step back as far as the disk shows it was made; why not, when it cannot. */
async function stepBack(step: RootMoveStep): Promise<string | null> {
  if (step.kind === 'link') {
    const link = lstat(step.path)
    return link?.isSymbolicLink() === true ? removeLink(step.path, step.target) : null
  }
  if (step.kind === 'rename') {
    const there = lstat(step.to) !== undefined
    const here = lstat(step.from) !== undefined
    if (there && !here) {
      fs.renameSync(step.to, step.from)
      return null
    }
    if (here && !there) {
      return null
    }
    return here ? `${step.from} and ${step.to} both exist` : `${step.from} and ${step.to} are both missing`
  }
  if (lstat(step.path) === undefined) {
    return null
  }
  if ((await fs.promises.readdir(step.path)).length > 0) {
    return `${step.path} holds files the move did not put there`
  }
  removeEmptyDir(step.path)
  return null
}

/** Where a pointer file is now: in the root, or back in the old working folder. */
function pointerNow(file: string, record: MoveRecord): string {
  const { work } = record
  if (lstat(file) !== undefined || work === null || !within(file, work.to)) {
    return file
  }
  return path.join(work.from, path.relative(work.to, file))
}

/** Writes each git pointer file back as it was, wherever it lies now; those it could not. */
function pointersBack(record: MoveRecord): string[] {
  return record.pointers.flatMap(({ file, before }) => {
    const now = pointerNow(file, record)
    try {
      if (lstat(now) !== undefined && fs.readFileSync(now, 'utf8') !== before) {
        fs.writeFileSync(now, before)
      }
      return []
    } catch (e) {
      return [`${now}: ${errorText(e)}`]
    }
  })
}

/**
 * Takes a move back from what the disk shows, whatever point it reached: the git pointers
 * written back, then each step last first, each only as far as it was made. Returns what it
 * could not take back; nothing when the agent is in its old folders again.
 */
async function rollBack(record: MoveRecord): Promise<string[]> {
  const problems = pointersBack(record)
  for (const step of record.steps.toReversed()) {
    const problem = await stepBack(step).catch((e: unknown) => errorText(e))
    if (problem !== null) {
      problems.push(problem)
    }
  }
  return problems
}

async function recoverOne(row: RootMoveRow, task: Task): Promise<boolean> {
  const problems = row.record === null ? ['the move left no record'] : await rollBack(row.record)
  if (problems.length === 0 && row.record !== null) {
    await rootMoves.rolledBack(task.id, row.record, backOf(task, row.record))
  } else {
    await rootMoves.stuck(task.id)
  }
  const done = problems.length === 0
  await (done ? clearMoveStall(task.id) : showMoveStall(task.id))
  await auditMove(task, 'system', {
    kind: done ? 'task.root_move_undone' : 'task.root_move_failed',
    summary: done
      ? `Took back the move of task "${task.title}" that a stop cut off, or that failed halfway`
      : `Could not take back the move of task "${task.title}" that a stop cut off or that failed halfway`,
    detail: { root: row.root, state: row.state, problems },
  })
  return done
}

/**
 * Takes back a move or an undo a stop cut off (a `moving` or `undoing` record) or one recorded as
 * stuck, from the record and what the disk shows: the folders go back to their old paths, every
 * row of the agent that names a path in its root gets its old path, and the agent is marked
 * undone, which the sweep leaves alone. What cannot go back keeps it stuck, shown in Needs you.
 * Returns the agents put back.
 */
export async function recoverRootMoves(
  states: readonly ('moving' | 'undoing' | 'stuck')[] = ['moving', 'undoing'],
): Promise<string[]> {
  const recovered: string[] = []
  for (const row of await rootMoves.all()) {
    const task = await tasks.get(row.task_id)
    if (task === undefined || !states.some((state) => state === row.state)) {
      continue
    }
    if (await recoverOne(row, task)) {
      recovered.push(task.id)
    }
  }
  return recovered
}

/**
 * Takes back one agent's half-done move or undo, as the operator's undo of a stuck agent does,
 * holding the agent's lane so a move still running finishes first.
 */
export async function recoverRootMove(taskId: string): Promise<boolean> {
  return inLane(taskId, async () =>
    whileMoving(taskId, async () => {
      const row = await rootMoves.get(taskId)
      const task = await tasks.get(taskId)
      const half = row?.state === 'stuck' || row?.state === 'moving' || row?.state === 'undoing'
      return row !== undefined && task !== undefined && half ? recoverOne(row, task) : false
    }),
  )
}

/**
 * At start-up, before any turn: shows agents a move left stuck, and takes back cut-off moves and
 * undos, each in the agent's lane as the operator's undo does.
 */
export async function recoverAtStart(): Promise<void> {
  for (const row of await rootMoves.all()) {
    if (row.state === 'stuck') {
      await showMoveStall(row.task_id)
    }
  }
  for (const row of await rootMoves.all()) {
    if (row.state === 'moving' || row.state === 'undoing') {
      await recoverRootMove(row.task_id)
    }
  }
}
