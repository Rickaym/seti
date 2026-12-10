import fs from 'node:fs'
import path from 'node:path'
import { within } from './path-within.js'

const PROC = '/proc'

function realOrNull(target: string): string | null {
  try {
    return fs.realpathSync(target)
  } catch {
    return null
  }
}

const processIds = async () => (await fs.promises.readdir(PROC).catch(() => [])).filter((name) => /^\d+$/.test(name))

/** The real paths processes work in, read from /proc; empty where there is no /proc. */
async function processCwds(): Promise<{ pid: string; cwd: string }[]> {
  const found = await Promise.all(
    (await processIds()).map(async (pid) => {
      const cwd = await fs.promises.readlink(path.join(PROC, pid, 'cwd')).catch(() => null)
      return cwd === null ? [] : [{ pid, cwd: cwd.replace(/ \(deleted\)$/, '') }]
    }),
  )
  return found.flat()
}

/** The git directory of a checkout or worktree at `dir`, or null when it is neither. */
export function gitDirOf(dir: string): string | null {
  const dotGit = path.join(dir, '.git')
  const folder = fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true
  const stat = folder ? fs.lstatSync(dotGit, { throwIfNoEntry: false }) : undefined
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
  const pids = await processIds()
  const stats = await Promise.all(
    pids.map(async (pid) => fs.promises.stat(path.join(PROC, pid, 'exe')).catch(() => null)),
  )
  const programs = new Map<string, string>()
  stats.forEach((stat, i) => {
    const pid = pids[i]
    if (stat !== null && pid !== undefined) {
      programs.set(`${String(stat.dev)}:${String(stat.ino)}`, pid)
    }
  })
  return programs
}

/** What every process works in and runs, read from /proc. */
interface ProcView {
  cwds: { pid: string; cwd: string }[]
  programs: Map<string, string>
}

let reading: Promise<ProcView> | null = null
let queued: Promise<ProcView> | null = null

async function readProc(): Promise<ProcView> {
  const read = Promise.all([processCwds(), programFiles()])
    .then(([cwds, programs]) => ({ cwds, programs }))
    .finally(() => {
      if (reading === read) {
        reading = null
      }
    })
  reading = read
  return read
}

/**
 * The processes as read after this call. Checks that ask while a read runs share the one read
 * that starts once it ends, so checks side by side do not each walk /proc.
 */
async function procView(): Promise<ProcView> {
  if (reading === null) {
    return readProc()
  }
  queued ??= reading.then(
    async () => {
      queued = null
      return readProc()
    },
    async () => {
      queued = null
      return readProc()
    },
  )
  return queued
}

/** A process whose program is one of the files right in `dir`, matched by inode across mounts. */
async function programUser(dir: string, programs: Map<string, string>): Promise<string | null> {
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

/** Why `dir` is in use as `view` saw the processes: a working folder, a program or a git lock. */
async function busyIn(dir: string, { cwds, programs }: ProcView): Promise<string | null> {
  const real = realOrNull(dir) ?? dir
  const user = cwds.find(({ cwd }) => within(cwd, real))
  if (user !== undefined) {
    return `process ${user.pid} works in ${user.cwd}`
  }
  const runner = await programUser(dir, programs)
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
 * Why each folder is in use now, from one read of the processes made after this call: a process
 * works in it or runs a program from it, or git holds a lock in it; else null.
 */
export async function busyReasons(dirs: readonly string[]): Promise<(string | null)[]> {
  if (dirs.length === 0) {
    return []
  }
  const view = await procView()
  return Promise.all(dirs.map(async (dir) => busyIn(dir, view)))
}

/**
 * A process whose command line names a path in one of the folders, such as a sandbox binding
 * one: a process inside a sandbox shows the sandbox's own paths as its working folder.
 */
export async function namingProcess(dirs: readonly string[]): Promise<string | null> {
  const named = [...new Set([...dirs, ...dirs.map((dir) => realOrNull(dir) ?? dir)])]
  for (const pid of await processIds()) {
    const line = await fs.promises.readFile(path.join(PROC, pid, 'cmdline'), 'utf8').catch(() => '')
    const arg = line.split('\0').find((part) => path.isAbsolute(part) && named.some((dir) => within(part, dir)))
    if (arg !== undefined) {
      return `process ${pid} names ${arg}`
    }
  }
  return null
}

/** Why a folder is in use now, as busyReasons says; else null. */
export const busyReason = async (dir: string): Promise<string | null> => (await busyReasons([dir]))[0] ?? null
