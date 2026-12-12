import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { SETI_HOME } from './config.js'
import { agentGitWithin } from './git.js'
import { lostIn, mainCheckouts } from './root-move-git.js'
import { rewritten, type Move, type RootMovePlan } from './root-move-plan.js'
import { freshSize } from './size-cache.js'

/** Where the manifests of agents' old layouts are kept, one file per agent. */
const MANIFEST_DIR = path.join(SETI_HOME, 'root-moves')

const GIT_TIMEOUT_MS = 20_000

/** One path of the old layout: its kind, its size and, for a git checkout, where it stood. */
interface ManifestEntry {
  path: string
  /** An `other` is a socket, pipe or device: a process's runtime state, not data. */
  kind: 'dir' | 'file' | 'link' | 'other'
  bytes: number
  /** The size is a floor: the walk stopped at its cap. */
  capped: boolean
  git?: { head: string; branch: string }
  /** For a checkout: the worktrees in the working folder git already found lost. */
  lost?: string[]
}

/** The old layout of one agent as it was just before its move. */
export interface Manifest {
  task_id: string
  title: string
  written_at: string
  root: string
  cwd: string
  /** Each folder the move renames, where it goes, and the paths directly in it. */
  folders: { from: string; to: string; entries: ManifestEntry[] }[]
  /** Every main checkout in the working folder, wherever it lies below it, and a moved worktree. */
  checkouts: ManifestEntry[]
}

/** Whether the path may be gone after the move: a socket or pipe dies with its process. */
export const transient = (entry: Pick<ManifestEntry, 'kind'>): boolean => entry.kind === 'other'

const manifestPath = (taskId: string) => path.join(MANIFEST_DIR, `${taskId}.json`)

const kindOf = (stat: fs.Stats): ManifestEntry['kind'] => {
  if (stat.isSymbolicLink()) {
    return 'link'
  }
  if (stat.isDirectory()) {
    return 'dir'
  }
  return stat.isFile() ? 'file' : 'other'
}

async function gitPlace(dir: string): Promise<{ head: string; branch: string }> {
  const read = async (...args: string[]) => agentGitWithin(GIT_TIMEOUT_MS, dir, ...args).catch(() => '')
  return { head: await read('rev-parse', 'HEAD'), branch: await read('rev-parse', '--abbrev-ref', 'HEAD') }
}

async function entryOf(target: string): Promise<ManifestEntry | null> {
  const stat = fs.lstatSync(target, { throwIfNoEntry: false })
  if (stat === undefined) {
    return null
  }
  const kind = kindOf(stat)
  const size = kind === 'dir' ? await freshSize(target) : { bytes: stat.size, capped: false }
  const git = kind === 'dir' && fs.existsSync(path.join(target, '.git')) ? { git: await gitPlace(target) } : {}
  return { path: target, kind, bytes: size.bytes, capped: size.capped, ...git }
}

async function folderOf(from: string, to: string) {
  const names = (await fs.promises.readdir(from)).toSorted((a, b) => a.localeCompare(b, 'en'))
  const entries: ManifestEntry[] = []
  for (const at of [from, ...names.map((name) => path.join(from, name))]) {
    const entry = await entryOf(at)
    if (entry !== null) {
      entries.push(entry)
    }
  }
  return { from, to, entries }
}

/** Every main checkout in the working folder, wherever below it, and a moved worktree. */
async function checkoutsOf(plan: Pick<RootMovePlan, 'work' | 'worktree'>): Promise<string[]> {
  const nested = plan.work === null ? [] : ((await mainCheckouts(plan.work.from)) ?? [])
  return plan.worktree === null || plan.work === null ? nested : [plan.work.from, ...nested]
}

const lostAt = async (checkout: string, work: Move | null): Promise<string[]> =>
  work === null ? [] : lostIn(checkout, work.from).catch(() => [])

/** The worktrees git already finds lost in each checkout of the working folder, before a move. */
export async function lostWorktrees(
  plan: Pick<RootMovePlan, 'work' | 'worktree'>,
): Promise<{ checkout: string; worktrees: string[] }[]> {
  const found = []
  for (const checkout of await checkoutsOf(plan)) {
    const worktrees = await lostAt(checkout, plan.work)
    if (worktrees.length > 0) {
      found.push({ checkout, worktrees })
    }
  }
  return found
}

/** The worktrees a checkout had lost before the move, at the paths they have after it. */
export const lostBefore = (checkout: Pick<ManifestEntry, 'lost'>, work: Move): string[] =>
  (checkout.lost ?? []).map((at) => rewritten(at, [work]))

/** Reads the old layout of the folders a move renames, without changing anything. */
async function readManifest(task: Task, plan: RootMovePlan): Promise<Manifest> {
  const folders = []
  for (const step of plan.steps) {
    if (step.kind === 'rename') {
      folders.push(await folderOf(step.from, step.to))
    }
  }
  const checkouts: ManifestEntry[] = []
  for (const main of await checkoutsOf(plan)) {
    const git = await gitPlace(main)
    checkouts.push({ path: main, kind: 'dir', bytes: 0, capped: false, git, lost: await lostAt(main, plan.work) })
  }
  const head = { task_id: task.id, title: task.title, written_at: new Date().toISOString() }
  return { ...head, root: plan.root, cwd: task.cwd, folders, checkouts }
}

/**
 * Writes the manifest of the agent's old layout to Seti's data folder before its move, so the
 * move can be checked against it afterwards; a manifest of an earlier try is replaced.
 */
export async function writeManifest(task: Task, plan: RootMovePlan): Promise<Manifest> {
  const manifest = await readManifest(task, plan)
  fs.mkdirSync(MANIFEST_DIR, { recursive: true, mode: 0o700 })
  fs.writeFileSync(manifestPath(task.id), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
  return manifest
}

/** The manifest written before the agent's move, or null when there is none. */
export function loadManifest(taskId: string): Manifest | null {
  const file = manifestPath(taskId)
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest) : null
}
