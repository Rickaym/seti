import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HOME_CACHES, REBUILDABLE_DIRS, REBUILDABLE_IF_IGNORED, type Task } from '@seti/shared'
import { busyReason, busyReasons, gitDirOf } from './busy-dirs.js'
import {
  AGENTS_ROOT,
  ARCHIVE_ROOT,
  CODEX_ROOT,
  GEMINI_ROOT,
  MOD_FETCH_ROOT,
  SANDBOX_ROOT,
  SCRATCH_ROOT,
  SHARED_TOOLS_ROOT,
  SETI_HOME,
  TRASH_ROOT,
  WORKTREE_ROOT,
} from './config.js'
import { deleteTree } from './delete-tree.js'
import { errorText } from './error-text.js'
import { forgetWorktree, mainCheckout } from './git.js'
import { within } from './path-within.js'
import { WORKSPACE_ROOT } from './workspace/dir.js'

/** The roots Seti makes folders of its own in, each folder exactly one level below its root. */
export const OWNED_ROOTS = {
  scratch: SCRATCH_ROOT,
  worktrees: WORKTREE_ROOT,
  workspace: WORKSPACE_ROOT,
  sandbox: SANDBOX_ROOT,
  archive: ARCHIVE_ROOT,
  modFetch: MOD_FETCH_ROOT,
  sharedTools: SHARED_TOOLS_ROOT,
  trash: TRASH_ROOT,
  codex: CODEX_ROOT,
  codexAccount: path.join(SETI_HOME, 'codex-account'),
  gemini: GEMINI_ROOT,
  agents: AGENTS_ROOT,
} as const

export type OwnedRoot = keyof typeof OWNED_ROOTS

/** What a task points at on disk: its working directory, added directories and repos. */
type DirUser = Pick<Task, 'id' | 'cwd' | 'dirs' | 'repos'>

const SCRATCH_NAME = /^[a-z0-9-]+$/

/** The folder that holds a sandboxed agent's private home, /tmp and run files. */
export const sandboxDirOf = (taskId: string) => path.join(SANDBOX_ROOT, taskId)

export const usedDirs = (task: DirUser): string[] => [task.cwd, ...task.dirs, ...task.repos.map((repo) => repo.dir)]

function realOrNull(target: string): string | null {
  try {
    return fs.realpathSync(target)
  } catch {
    return null
  }
}

/**
 * The scratch folder Seti made for the task: its working directory or an added one, right in the
 * scratch root and named `<title slug>-<first 8 of its id>` the way createScratchDir names it.
 */
export function scratchDirOf(task: Pick<Task, 'id' | 'cwd' | 'dirs'>): string | null {
  const suffix = `-${task.id.slice(0, 8)}`
  return (
    [task.cwd, ...task.dirs].find((dir) => {
      const name = path.basename(dir)
      return (
        path.dirname(dir) === SCRATCH_ROOT &&
        SCRATCH_NAME.test(name) &&
        name.endsWith(suffix) &&
        name.length > suffix.length
      )
    }) ?? null
  )
}

/** A root so broad that one level below it holds folders Seti never made. */
function tooBroad(root: string): boolean {
  const resolved = path.resolve(root)
  return resolved === path.parse(resolved).root || resolved === os.homedir()
}

/** Why `dir` is not a plain absolute path one level below `rootPath`, or null when it is. */
function shapeRefusal(dir: string, rootPath: string): string | null {
  if (!path.isAbsolute(dir) || path.normalize(dir) !== dir || dir.endsWith(path.sep)) {
    return `${dir} is not a plain absolute path`
  }
  if (tooBroad(rootPath)) {
    return `${rootPath} is too broad a root to remove folders from`
  }
  return dir === rootPath || path.dirname(dir) !== rootPath ? `${dir} is not directly inside ${rootPath}` : null
}

/**
 * Makes a new folder `name` exactly one level below an owned root, mode 700, making the root
 * first when it is missing; refuses a name that is not one plain level or a folder already there.
 */
export function makeOwnedDir(root: OwnedRoot, name: string): string {
  const rootPath = OWNED_ROOTS[root]
  const dir = path.join(rootPath, name)
  const shape = shapeRefusal(dir, rootPath)
  if (shape !== null) {
    throw new Error(shape)
  }
  fs.mkdirSync(rootPath, { recursive: true, mode: 0o700 })
  fs.mkdirSync(dir, { mode: 0o700 })
  return dir
}

/** Removes a folder Seti made that holds nothing again, as when undoing a move it began. */
export function removeEmptyDir(dir: string): void {
  fs.rmdirSync(dir)
}

/** Removes the symlink Seti left at `link` while it still points at `target`; else says why not. */
export function removeLink(link: string, target: string): string | null {
  const stat = fs.lstatSync(link, { throwIfNoEntry: false })
  if (stat === undefined) {
    return null
  }
  if (!stat.isSymbolicLink() || fs.readlinkSync(link) !== target) {
    return `${link} is no longer the link to ${target}`
  }
  fs.unlinkSync(link)
  return null
}

/** Why `dir` is not a real directory whose real path stays in the root; else that real path. */
function entryRefusal(dir: string, rootPath: string): { refusal: string } | { real: string } {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (stat === undefined) {
    return { refusal: `${dir} does not exist` }
  }
  if (stat.isSymbolicLink()) {
    return { refusal: `${dir} is a symlink` }
  }
  if (!stat.isDirectory()) {
    return { refusal: `${dir} is not a directory` }
  }
  const realRoot = realOrNull(rootPath)
  const real = realOrNull(dir)
  if (realRoot === null || real === null || real !== path.join(realRoot, path.basename(dir))) {
    return { refusal: `${dir} resolves outside ${rootPath}` }
  }
  return { real }
}

/**
 * Why Seti must not remove `dir` from `root`, or null when it may. It may only when `dir` is a
 * plain absolute path exactly one level below the root, a real directory rather than a symlink,
 * whose real path stays in the root, and that no task in `others` uses or works inside.
 */
export function removalRefusal(dir: string, root: OwnedRoot, others: readonly DirUser[]): string | null {
  const rootPath = OWNED_ROOTS[root]
  const shape = shapeRefusal(dir, rootPath)
  if (shape !== null) {
    return shape
  }
  const entry = entryRefusal(dir, rootPath)
  if ('refusal' in entry) {
    return entry.refusal
  }
  return userRefusal(dir, entry.real, others)
}

/** Which of `users` points at `dir` or inside it, by its path or its real path. */
function userRefusal(dir: string, real: string, users: readonly DirUser[]): string | null {
  for (const user of users) {
    const used = usedDirs(user).find((p) => within(p, dir) || within(realOrNull(p) ?? p, real))
    if (used !== undefined) {
      return `agent ${user.id} uses ${used}`
    }
  }
  return null
}

/**
 * Removes a folder after checking it again, a read-only one made writable first, as Codex's are;
 * returns why it refused instead when it must not.
 */
export async function removeOwnedDir(dir: string, root: OwnedRoot, others: readonly DirUser[]): Promise<string | null> {
  const refusal = removalRefusal(dir, root, others) ?? (await busyReason(dir))
  if (refusal !== null) {
    return refusal
  }
  await removeChecked(dir)
  return null
}

/** Removes a folder already checked, and drops it from its repository's worktrees if it is one. */
async function removeChecked(dir: string): Promise<void> {
  const linked = gitDirOf(dir) !== null && fs.lstatSync(path.join(dir, '.git')).isFile()
  const main = linked ? mainCheckout(dir) : null
  const { mode } = await fs.promises.stat(dir)
  if ((mode & 0o200) === 0) {
    await fs.promises.chmod(dir, mode | 0o700)
  }
  await fs.promises.rm(dir, { recursive: true, maxRetries: 2 })
  if (main !== null) {
    await forgetWorktree(main, dir)
  }
}

/** Where a root's folders wait while they are deleted; its dot keeps it out of every listing. */
const DOOMED = '.doomed'

/** A folder moved aside to be deleted: where it lies now, where it was, and its main checkout. */
export interface Doomed {
  dir: string
  from: string
  main: string | null
}

/** A root's doomed folder, made when `make`; null unless it is a real folder right in the root. */
async function doomedRoot(root: OwnedRoot, make: boolean): Promise<string | null> {
  const rootPath = OWNED_ROOTS[root]
  const dir = path.join(rootPath, DOOMED)
  if (make) {
    await fs.promises.mkdir(dir, { mode: 0o700 }).catch(() => undefined)
  }
  const realRoot = realOrNull(rootPath)
  const isDir = fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === true
  return isDir && realRoot !== null && realOrNull(dir) === path.join(realRoot, DOOMED) ? dir : null
}

async function moveAside(dir: string, root: OwnedRoot): Promise<Doomed | string> {
  const aside = await doomedRoot(root, true)
  if (aside === null) {
    return `${path.join(OWNED_ROOTS[root], DOOMED)} is not a plain folder`
  }
  const linked = gitDirOf(dir) !== null && fs.lstatSync(path.join(dir, '.git')).isFile()
  const main = linked ? mainCheckout(dir) : null
  const doomed = path.join(aside, `${path.basename(dir)}.${randomBytes(4).toString('hex')}`)
  await fs.promises.rename(dir, doomed)
  return { dir: doomed, from: dir, main }
}

/**
 * Moves each folder into its root's doomed folder after checking it again, all against one read
 * of the processes, so they leave every listing at once; deleteDoomed then frees their bytes.
 * Returns why it refused instead for each one it must not move.
 */
export async function doomOwnedDirs(
  items: readonly { dir: string; root: OwnedRoot }[],
  others: readonly DirUser[],
): Promise<(Doomed | string)[]> {
  const refusals = items.map(({ dir, root }) => removalRefusal(dir, root, others))
  const open = items.filter((_, i) => refusals[i] === null)
  const reasons = await busyReasons(open.map(({ dir }) => dir))
  const busy = new Map(open.map(({ dir }, i) => [dir, reasons[i] ?? null]))
  return Promise.all(items.map(async ({ dir, root }, i) => refusals[i] ?? busy.get(dir) ?? moveAside(dir, root)))
}

/** Deletes a doomed folder for good; when that fails, moves it back and says why. */
export async function deleteDoomed(doomed: Doomed): Promise<string | null> {
  try {
    await deleteTree(doomed.dir)
  } catch (e) {
    if (!fs.existsSync(doomed.from)) {
      await fs.promises.rename(doomed.dir, doomed.from).catch(() => undefined)
    }
    return errorText(e)
  }
  if (doomed.main !== null) {
    await forgetWorktree(doomed.main, doomed.from)
  }
  return null
}

/** Deletes what an interrupted removal left in the roots' doomed folders; returns what went. */
export async function deleteLeftDoomed(): Promise<string[]> {
  const asides = await Promise.all(
    (Object.keys(OWNED_ROOTS) as OwnedRoot[]).map(async (root) => doomedRoot(root, false)),
  )
  const listed = await Promise.all(
    asides.map(async (aside) => (aside === null ? [] : fs.promises.readdir(aside, { withFileTypes: true }))),
  )
  const left = listed.flatMap((entries, i) =>
    entries.flatMap((entry) => (entry.isDirectory() ? [path.join(asides[i] ?? '', entry.name)] : [])),
  )
  const deleted = await Promise.all(
    left.map(async (dir) =>
      deleteTree(dir).then(
        () => [dir],
        () => [],
      ),
    ),
  )
  return deleted.flat()
}

/** Removes a worktree Seti made and drops its record from the repository at `repoPath`. */
export async function removeWorktree(repoPath: string, dir: string): Promise<void> {
  if (fs.existsSync(dir)) {
    const refusal = await removeOwnedDir(dir, 'worktrees', [])
    if (refusal !== null) {
      throw new Error(refusal)
    }
  }
  await forgetWorktree(repoPath, dir)
}

const REBUILDABLE_NAMES = new Set<string>([...REBUILDABLE_DIRS, ...REBUILDABLE_IF_IGNORED])

/** Where a rebuildable folder lies: an agent's own folder, one level below an owned root. */
export interface NestedIn {
  base: string
  root: OwnedRoot
}

/** An entry right in a rooted agent's /tmp, which the nightly sweep may remove, file or folder. */
const isTmpEntry = (dir: string, { base, root }: NestedIn) =>
  root === 'agents' && path.dirname(dir) === path.join(base, 'rw', 'tmp')

/** Folders with no rebuildable name Seti may empty: a sandbox's /tmp, root /tmp entries, caches. */
function rebuildableByPlace(dir: string, inside: NestedIn): boolean {
  const { base, root } = inside
  if (root === 'sandbox') {
    return dir === path.join(base, 'tmp')
  }
  return (
    root === 'agents' &&
    (isTmpEntry(dir, inside) || HOME_CACHES.some((cache) => dir === path.join(base, 'rw', 'home', cache)))
  )
}

/** A root's `rw` and the home, /tmp and working folder in it, which the agent needs to start. */
const isRootFrame = (dir: string, { base, root }: NestedIn) =>
  root === 'agents' && ['', 'home', 'tmp', 'work'].some((name) => dir === path.join(base, 'rw', name))

/**
 * Why Seti must not remove `dir`, a rebuildable folder in the agent folder `base`, or null
 * when it may: `base` passes the same checks as a folder Seti removes whole, and `dir` is a
 * plain path inside it with a rebuildable name, a real directory reached through no symlink.
 */
export function nestedRefusal(dir: string, inside: NestedIn, others: readonly DirUser[]): string | null {
  const baseRefusal = removalRefusal(inside.base, inside.root, others)
  if (baseRefusal !== null) {
    return baseRefusal
  }
  const plain = plainInside(dir, inside)
  if (plain !== null) {
    return plain
  }
  if (isRootFrame(dir, inside)) {
    return `${dir} is a folder the agent needs to start; only what is in it may go`
  }
  if (!REBUILDABLE_NAMES.has(path.basename(dir)) && !rebuildableByPlace(dir, inside)) {
    return `${dir} is not a rebuildable folder`
  }
  return realDirInside(dir, inside, isTmpEntry(dir, inside))
}

function plainInside(dir: string, inside: NestedIn): string | null {
  if (!path.isAbsolute(dir) || path.normalize(dir) !== dir || dir === inside.base || !within(dir, inside.base)) {
    return `${dir} is not a plain path inside ${inside.base}`
  }
  return null
}

/** Why `dir` is not a directory, or a file when `fileOk`, reached through no symlink, or null. */
function realDirInside(dir: string, inside: NestedIn, fileOk = false): string | null {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  const file = fileOk && stat?.isFile() === true
  if (stat?.isDirectory() !== true && !file) {
    return `${dir} is not a directory`
  }
  const realBase = realOrNull(inside.base)
  const reached = file ? path.dirname(dir) : dir
  if (realBase === null || realOrNull(reached) !== path.join(realBase, path.relative(inside.base, reached))) {
    return `${dir} is reached through a symlink`
  }
  return null
}

/**
 * Why Seti must not remove the repository `dir` inside the agent folder `base`, or null when it
 * may: `base` passes the checks for `others`, `dir` is a plain path below it reached through no
 * symlink and tops a repository, and none of `users` points at it or inside it.
 */
function nestedRepoRefusal(
  dir: string,
  inside: NestedIn,
  others: readonly DirUser[],
  users: readonly DirUser[],
): string | null {
  const refusal =
    removalRefusal(inside.base, inside.root, others) ?? plainInside(dir, inside) ?? realDirInside(dir, inside)
  if (refusal !== null) {
    return refusal
  }
  return gitDirOf(dir) === null
    ? `${dir} is not the top of a repository`
    : userRefusal(dir, realOrNull(dir) ?? dir, users)
}

/** Removes a repository inside an agent folder after checking it again; else why not. */
export async function removeNestedRepo(
  dir: string,
  inside: NestedIn,
  others: readonly DirUser[],
  users: readonly DirUser[],
): Promise<string | null> {
  const refusal = nestedRepoRefusal(dir, inside, others, users) ?? (await busyReason(dir))
  if (refusal !== null) {
    return refusal
  }
  await removeChecked(dir)
  return null
}

/** Removes a rebuildable folder in an agent's folder after checking both again; else why not. */
export async function removeNestedDir(
  dir: string,
  inside: NestedIn,
  others: readonly DirUser[],
): Promise<string | null> {
  const refusal = nestedRefusal(dir, inside, others) ?? (await busyReason(inside.base)) ?? (await busyReason(dir))
  if (refusal !== null) {
    return refusal
  }
  await fs.promises.rm(dir, { recursive: true, maxRetries: 2 })
  return null
}

const RELEASE_DIR = /^(?:seti-\d+\.\d+\.\d+|\.unpack\.[A-Za-z0-9]+)$/

/**
 * Removes an unpacked release, or an unpack an installer left behind, from right in the releases
 * folder of an install; returns why it refused instead when the folder is not one or is in use.
 */
export async function removeReleaseDir(releasesRoot: string, name: string): Promise<string | null> {
  if (!RELEASE_DIR.test(name)) {
    return `${name} is not a release folder`
  }
  const dir = path.join(releasesRoot, name)
  if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) {
    return `${dir} is not a folder`
  }
  const refusal = await busyReason(dir)
  if (refusal !== null) {
    return refusal
  }
  await fs.promises.rm(dir, { recursive: true, maxRetries: 2 })
  return null
}
