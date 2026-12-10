import fs from 'node:fs'
import path from 'node:path'
import type { RootMoveStep } from '@seti/shared'
import { errorText } from './error-text.js'
import { makeOwnedDir, removeEmptyDir, removeLink } from './owned-dirs.js'

/** Takes one change back. */
type Undo = () => void | Promise<void>

/** One change of a move, in words for the audit, and what makes it and returns its undo. */
export interface MoveAction {
  what: string
  make: () => Undo | Promise<Undo>
}

/** A change that failed after a partial effect it could not take back, naming what is left. */
export class PartialFailure extends Error {
  readonly left: string[]

  constructor(message: string, left: string[]) {
    super(left.length === 0 ? message : `${message}; could not take back ${left.join(', ')}`)
    this.left = left
  }
}

/** How a run of changes went: all made, or one failed and those before it were undone. */
export type MoveRun =
  { ok: true; made: string[] } | { ok: false; failed: string; error: string; undone: string[]; undoFailures: string[] }

const exists = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false }) !== undefined

function renamed(from: string, to: string): Undo {
  if (exists(to)) {
    throw new Error(`${to} exists`)
  }
  fs.renameSync(from, to)
  return () => {
    if (exists(from)) {
      throw new Error(`${from} exists again`)
    }
    fs.renameSync(to, from)
  }
}

function made(dir: string): Undo {
  fs.mkdirSync(dir, { mode: 0o700 })
  return () => {
    removeEmptyDir(dir)
  }
}

function linked(link: string, target: string): Undo {
  fs.symlinkSync(target, link)
  return () => {
    const problem = removeLink(link, target)
    if (problem !== null) {
      throw new Error(problem)
    }
  }
}

function madeRoot(root: string): Undo {
  if (makeOwnedDir('agents', path.basename(root)) !== root) {
    throw new Error(`${root} is not in the agents root`)
  }
  return () => {
    removeEmptyDir(root)
  }
}

/** The change one planned step makes: a folder made, renamed or linked. */
export function stepAction(step: RootMoveStep): MoveAction {
  switch (step.kind) {
    case 'root':
      return { what: `made ${step.path}`, make: () => madeRoot(step.path) }
    case 'mkdir':
      return { what: `made ${step.path}`, make: () => made(step.path) }
    case 'rename':
      return { what: `moved ${step.from} to ${step.to}`, make: () => renamed(step.from, step.to) }
    case 'link':
      return { what: `linked ${step.path} to ${step.target}`, make: () => linked(step.path, step.target) }
  }
}

/** Takes back every change made, last first; returns the ones it could not take back. */
async function undoAll(
  changes: readonly { what: string; undo: Undo }[],
): Promise<{ undone: string[]; failures: string[] }> {
  const undone: string[] = []
  const failures: string[] = []
  for (const change of changes.toReversed()) {
    try {
      await change.undo()
      undone.push(change.what)
    } catch (e) {
      failures.push(`${change.what}: ${errorText(e)}`)
    }
  }
  return { undone, failures }
}

/**
 * Makes each change in order. When one fails, every change made before it is taken back, last
 * first, so the agent is as it was; what could not be taken back is reported. `before` runs
 * before each change, as a test that fails the run at a chosen step does.
 */
export async function runActions(
  actions: readonly MoveAction[],
  before: (index: number, what: string) => void | Promise<void> = () => undefined,
): Promise<MoveRun> {
  const done: { what: string; undo: Undo }[] = []
  for (const [index, action] of actions.entries()) {
    try {
      await before(index, action.what)
      done.push({ what: action.what, undo: await action.make() })
    } catch (e) {
      const { undone, failures } = await undoAll(done)
      const left = e instanceof PartialFailure ? e.left.map((file) => `${action.what}: ${file}`) : []
      return { ok: false, failed: action.what, error: errorText(e), undone, undoFailures: [...left, ...failures] }
    }
  }
  return { ok: true, made: done.map((change) => change.what) }
}
