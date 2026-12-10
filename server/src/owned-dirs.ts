import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { REBUILDABLE_DIRS, REBUILDABLE_IF_IGNORED, type Task } from '@seti/shared'
import {
  ARCHIVE_ROOT,
  CODEX_ROOT,
  GEMINI_ROOT,
  MOD_FETCH_ROOT,
  SANDBOX_ROOT,
  SCRATCH_ROOT,
  SHARED_TOOLS_ROOT,
  TRASH_ROOT,
  WORKTREE_ROOT,
} from './config.js'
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
  gemini: GEMINI_ROOT,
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
export function scratchDirOf(task: DirUser): string | null {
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

const PROC = '/proc'

/** The real paths processes work in, read from /proc; empty where there is no /proc. */
async function processCwds(): Promise<{ pid: string; cwd: string }[]> {
  const pids = (await fs.promises.readdir(PROC).catch(() => [])).filter((name) => /^\d+$/.test(name))
  const found = await Promise.all(
    pids.map(async (pid) => {
      const cwd = await fs.promises.readlink(path.join(PROC, pid, 'cwd')).catch(() => null)
      return cwd === null ? [] : [{ pid, cwd: cwd.replace(/ \(deleted\)$/, '') }]
    }),
  )
  return found.flat()
}

/** The git directory of a checkout or worktree at `dir`, or null when it is neither. */
function gitDirOf(dir: string): string | null {
  const dotGit = path.join(dir, '.git')
  const stat = fs.lstatSync(dotGit, { throwIfNoEntry: false })
  if (stat?.isDirectory() === true) {
    return dotGit
  }
  if (stat?.isFile() !== true) {
    return null
  }
  const line = /^gitdir: (.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trim()
  return line === undefined ? null : path.resolve(dir, line)
}

/** Each running program's file as `dev:ino`, mapped to one process that runs it. */
async function programFiles(): Promise<Map<string, string>> {
  const pids = (await fs.promises.readdir(PROC).catch(() => [])).filter((name) => /^\d+$/.test(name))
  const programs = new Map<string, string>()
  for (const pid of pids) {
    const stat = await fs.promises.stat(path.join(PROC, pid, 'exe')).catch(() => null)
    if (stat !== null) {
      programs.set(`${String(stat.dev)}:${String(stat.ino)}`, pid)
    }
  }
  return programs
}

/** A process whose program is one of the files right in `dir`, matched by inode across mounts. */
async function programUser(dir: string): Promise<string | null> {
  const programs = await programFiles()
  const handle = programs.size === 0 ? null : await fs.promises.opendir(dir).catch(() => null)
  if (handle === null) {
    return null
  }
  try {
    for await (const entry of handle) {
      const stat = entry.isFile() ? await fs.promises.lstat(path.join(dir, entry.name)).catch(() => null) : null
      const pid = stat === null ? undefined : programs.get(`${String(stat.dev)}:${String(stat.ino)}`)
      if (pid !== undefined) {
        return pid
      }
    }
  } catch {
    return null
  }
  return null
}

/**
 * Why a folder is in use now: a process works in it or runs a program from it, or git holds a
 * lock in it; else null.
 */
export async function busyReason(dir: string): Promise<string | null> {
  const real = realOrNull(dir) ?? dir
  const user = (await processCwds()).find(({ cwd }) => within(cwd, real))
  if (user !== undefined) {
    return `process ${user.pid} works in ${user.cwd}`
  }
  const runner = await programUser(dir)
  if (runner !== null) {
    return `process ${runner} runs a program in ${dir}`
  }
  const gitDir = gitDirOf(dir)
  if (gitDir !== null && fs.existsSync(path.join(gitDir, 'index.lock'))) {
    return `git holds a lock in ${dir}`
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

/** The one folder with no rebuildable name that Clean empties: a sandbox's own /tmp. */
const isSandboxTmp = (dir: string, { base, root }: NestedIn) => root === 'sandbox' && dir === path.join(base, 'tmp')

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
  if (!REBUILDABLE_NAMES.has(path.basename(dir)) && !isSandboxTmp(dir, inside)) {
    return `${dir} is not a rebuildable folder`
  }
  return realDirInside(dir, inside)
}

function plainInside(dir: string, inside: NestedIn): string | null {
  if (!path.isAbsolute(dir) || path.normalize(dir) !== dir || dir === inside.base || !within(dir, inside.base)) {
    return `${dir} is not a plain path inside ${inside.base}`
  }
  return null
}

/** Why `dir` is not a directory reached from the base through no symlink, or null. */
function realDirInside(dir: string, inside: NestedIn): string | null {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (stat?.isDirectory() !== true) {
    return `${dir} is not a directory`
  }
  const realBase = realOrNull(inside.base)
  if (realBase === null || realOrNull(dir) !== path.join(realBase, path.relative(inside.base, dir))) {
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
