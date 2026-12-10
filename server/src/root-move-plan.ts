import fs from 'node:fs'
import path from 'node:path'
import type { RootMovePreview, RootMoveStep, Task } from '@seti/shared'
import { newAgentRoot } from './agent-paths.js'
import { socketDepthProblem } from './agent-root.js'
import { AGENTS_ROOT, CLAUDE_HOME } from './config.js'
import { errorText } from './error-text.js'
import { readMounts, sameMount, type MountPoint } from './mount-of.js'
import { sandboxDirOf, scratchDirOf } from './owned-dirs.js'
import { within } from './path-within.js'
import { projectSlug } from './sandbox-mounts.js'
import { SECRETS, workspaceDir } from './workspace/dir.js'

/** `move_quiet`: an agent moves only once it, and its folders, stayed unchanged this long. */
export const MOVE_QUIET_MS = 24 * 60 * 60_000

/** A folder of the older layout and its place in the root. */
export interface Move {
  from: string
  to: string
}

/** Everything one move of an agent into its root does, in order, worked out before any of it. */
export interface RootMovePlan {
  taskId: string
  root: string
  /** Folders made, renamed and linked, then Claude Code's project folders renamed. */
  steps: RootMoveStep[]
  /** Each old folder's new place, longest first, for the paths Seti keeps in its database. */
  rewrites: Move[]
  /** The working folder Seti made and its new place, where checkouts are repaired; else null. */
  work: Move | null
  /** The working directory after the move: the same unless it lies in the moved working folder. */
  cwd: string
  /** The session the agent resumes, which its first turn after the move must carry on. */
  sessionId: string | null
}

/** Why an agent does not move now; a lasting one holds until the user changes something. */
interface MoveRefusal {
  reason: string
  lasting: boolean
}

export type PlanOutcome = { plan: RootMovePlan; refusal: MoveRefusal | null } | { plan: null; refusal: MoveRefusal }

/** Names the root keeps for itself, which an entry of the old sandbox folder must not take. */
const RESERVED = new Set(['rw', 'files', 'secrets'])

const lstat = (target: string) => fs.lstatSync(target, { throwIfNoEntry: false })

/** Why `dir` cannot be renamed as one of the agent's folders, or null when it can. */
function folderProblem(dir: string): string | null {
  const stat = lstat(dir)
  if (stat === undefined) {
    return `${dir} is missing`
  }
  if (stat.isSymbolicLink()) {
    return `${dir} is a symlink`
  }
  if (!stat.isDirectory()) {
    return `${dir} is not a folder`
  }
  const uid = process.getuid?.()
  return uid !== undefined && stat.uid !== uid ? `${dir} belongs to another user` : null
}

/** The folders of the older layout the agent has, each checked; `entries` are the sandbox's. */
interface Sources {
  work: string | null
  workspace: string | null
  secrets: string | null
  sandbox: string | null
  entries: string[]
}

/** A reason the agent cannot move until the user changes something. */
class Lasting extends Error {}

const lasting = (reason: string): PlanOutcome => ({ plan: null, refusal: { reason, lasting: true } })

/** Throws when a folder is not a plain folder of Seti's user. */
function requireFolder(dir: string): string {
  const problem = folderProblem(dir)
  if (problem !== null) {
    throw new Lasting(problem)
  }
  return dir
}

/** The folder if it exists, refused when it is not a plain folder of Seti's user; else null. */
const optional = (dir: string): string | null => (lstat(dir) === undefined ? null : requireFolder(dir))

async function sandboxEntries(sandbox: string | null): Promise<string[]> {
  if (sandbox === null) {
    return []
  }
  const entries = (await fs.promises.readdir(sandbox)).toSorted((a, b) => a.localeCompare(b, 'en'))
  const taken = entries.find((name) => RESERVED.has(name))
  if (taken !== undefined) {
    throw new Lasting(`${path.join(sandbox, taken)} has a name the root keeps for itself`)
  }
  for (const name of ['home', 'tmp'].filter((entry) => entries.includes(entry))) {
    requireFolder(path.join(sandbox, name))
  }
  return entries
}

async function readSources(task: Task): Promise<Sources> {
  const scratch = scratchDirOf(task)
  const work = scratch === null ? null : requireFolder(scratch)
  const workspace = optional(workspaceDir(task.id))
  const sandbox = optional(sandboxDirOf(task.id))
  return {
    work,
    workspace,
    secrets: optional(path.join(workspaceDir(task.id), SECRETS)),
    sandbox,
    entries: await sandboxEntries(sandbox),
  }
}

/** The nearest folder at or above `dir` that exists, where the root will be made. */
function existingAbove(dir: string): string {
  let at = dir
  while (lstat(at) === undefined && path.dirname(at) !== at) {
    at = path.dirname(at)
  }
  return at
}

/** The first old folder that a rename could not carry into the agents root. */
function otherMount(sources: Sources, mounts: readonly MountPoint[] | null | undefined): string | null {
  const target = existingAbove(AGENTS_ROOT)
  const known = mounts === undefined ? readMounts() : mounts
  const held = [sources.work, sources.workspace, sources.sandbox].filter((dir) => dir !== null)
  return held.find((dir) => !sameMount(dir, target, known)) ?? null
}

/** A rename into the root, or a fresh folder there when the older layout had none. */
const placed = (from: string | null, to: string): RootMoveStep =>
  from === null ? { kind: 'mkdir', path: to } : { kind: 'rename', from, to }

/** Where each old folder goes: work, home and /tmp into `rw/`, the rest beside it. */
function folderMoves(root: string, sources: Sources): { steps: RootMoveStep[]; moves: Move[] } {
  const rw = path.join(root, 'rw')
  const inSandbox = (name: string) =>
    sources.sandbox !== null && sources.entries.includes(name) ? path.join(sources.sandbox, name) : null
  const rest = sources.entries.filter((name) => name !== 'home' && name !== 'tmp')
  const steps: RootMoveStep[] = [
    { kind: 'root', path: root },
    { kind: 'mkdir', path: rw },
    placed(sources.work, path.join(rw, 'work')),
    placed(inSandbox('home'), path.join(rw, 'home')),
    placed(inSandbox('tmp'), path.join(rw, 'tmp')),
    placed(sources.secrets, path.join(root, 'secrets')),
    placed(sources.workspace, path.join(root, 'files')),
    ...rest.map((name) => placed(inSandbox(name), path.join(root, name))),
    ...['run', 'ssh'].filter((name) => !rest.includes(name)).map((name) => placed(null, path.join(root, name))),
  ]
  const moves = steps.flatMap((step) => (step.kind === 'rename' ? [{ from: step.from, to: step.to }] : []))
  return { steps, moves }
}

/** A symlink at each old folder's path to its new place; the secrets need none, nor the root. */
function links(moves: readonly Move[], secrets: string | null): RootMoveStep[] {
  return moves
    .filter((move) => move.from !== secrets)
    .map((move): RootMoveStep => ({ kind: 'link', path: move.from, target: move.to }))
}

/** A path rewritten by the longest old folder that holds it; unchanged outside all of them. */
export function rewritten(target: string, rewrites: readonly Move[]): string {
  const move = rewrites.find((each) => within(target, each.from))
  return move === undefined ? target : path.join(move.to, path.relative(move.from, target))
}

/** Claude Code's project folders of the paths in the moved working folder, each to its new slug. */
function projectMoves(task: Task, work: Move | null, rewrites: readonly Move[]): RootMoveStep[] {
  if (work === null) {
    return []
  }
  const projects = path.join(CLAUDE_HOME, 'projects')
  const inWork = [work.from, task.cwd, ...task.dirs, ...task.read_dirs, ...task.repos.map((repo) => repo.dir)]
  const paths = [...new Set(inWork.filter((dir) => within(dir, work.from)))]
  return paths.flatMap((dir): RootMoveStep[] => {
    const from = path.join(projects, projectSlug(dir))
    if (lstat(from) === undefined) {
      return []
    }
    const to = path.join(projects, projectSlug(rewritten(dir, rewrites)))
    requireFolder(from)
    if (lstat(to) !== undefined) {
      throw new Lasting(`${to} already exists`)
    }
    return [{ kind: 'rename', from, to }]
  })
}

/** Why the agent cannot have a root at all, or null when it may. */
function agentProblem(task: Task): string | null {
  if (task.archived_at !== null) {
    return 'it is archived'
  }
  if (task.home_access) {
    return 'its sandbox shows your home folders, which a root does not hold'
  }
  const root = newAgentRoot(task.id)
  return lstat(root) === undefined ? socketDepthProblem(task.id) : `${root} already exists`
}

/**
 * What moving an agent of the older layout into its own root would do, worked out without
 * changing anything: every folder made, renamed and linked, the paths Seti rewrites, and the
 * working directory after it. A refusal says why it does not move now; a lasting one comes with
 * no plan. Running turns, processes and recent changes inside the folders are checked by the
 * move itself (root-move.ts), since they need the processes read.
 */
export async function planRootMove(
  task: Task,
  at = Date.now(),
  mounts?: readonly MountPoint[] | null,
): Promise<PlanOutcome> {
  try {
    return await planned(task, at, mounts)
  } catch (e) {
    return lasting(e instanceof Lasting ? e.message : `its folders could not be read: ${errorText(e)}`)
  }
}

/** What a move would do for an agent of the older layout, for Storage; null for one with a root. */
export async function previewRootMove(task: Task, at = Date.now()): Promise<RootMovePreview | null> {
  if (task.root !== null) {
    return null
  }
  const { plan, refusal } = await planRootMove(task, at)
  if (plan === null) {
    return { state: 'skipped', reason: refusal.reason, steps: [], cwd: null }
  }
  const state = refusal === null ? 'ready' : 'waiting'
  return { state, reason: refusal?.reason ?? null, steps: plan.steps, cwd: plan.cwd }
}

async function planned(task: Task, at: number, mounts: readonly MountPoint[] | null | undefined): Promise<PlanOutcome> {
  const problem = agentProblem(task)
  if (problem !== null) {
    return lasting(problem)
  }
  const sources = await readSources(task)
  const far = otherMount(sources, mounts)
  if (far !== null) {
    return lasting(`${far} is on another filesystem than ${AGENTS_ROOT}`)
  }
  const root = newAgentRoot(task.id)
  const { steps, moves } = folderMoves(root, sources)
  const rewrites = moves.toSorted((a, b) => b.from.length - a.from.length)
  const work = moves.find((move) => move.from === sources.work) ?? null
  const plan: RootMovePlan = {
    taskId: task.id,
    root,
    steps: [...steps, ...links(moves, sources.secrets), ...projectMoves(task, work, rewrites)],
    rewrites,
    work,
    cwd: rewritten(task.cwd, rewrites),
    sessionId: task.session_id,
  }
  const quiet = at - Date.parse(task.updated_at) >= MOVE_QUIET_MS
  return { plan, refusal: quiet ? null : { reason: 'it was active in the last day', lasting: false } }
}
