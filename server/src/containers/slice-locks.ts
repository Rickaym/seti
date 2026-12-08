import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SETI_HOME, SLICE_LOCKS } from '../config.js'

/** A running Seti's mark on a slice, seen by every Seti of this user on this host. */
export interface SliceLock {
  pid: number
  /** The process's start time, so a reused pid does not keep a dead Seti's mark. */
  start: string
  home: string
  task: string
  title: string
}

/** The start time /proc gives a process, or null when it no longer runs. */
function startOf(pid: number): string | null {
  try {
    const stat = fs.readFileSync(`/proc/${String(pid)}/stat`, 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? null
  } catch {
    return null
  }
}

const me = () => ({ pid: process.pid, start: startOf(process.pid) ?? '', home: SETI_HOME })

/** The lock folder, made private to this user; one another user owns is refused. */
function lockDir(): string {
  fs.mkdirSync(SLICE_LOCKS, { recursive: true, mode: 0o700 })
  const stat = fs.lstatSync(SLICE_LOCKS)
  if (!stat.isDirectory() || stat.uid !== os.userInfo().uid) {
    throw new Error(`${SLICE_LOCKS} is not a folder of this user's`)
  }
  return SLICE_LOCKS
}

const fileOf = (index: number) => path.join(lockDir(), `${String(index)}.json`)

function readLock(file: string): SliceLock | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as SliceLock
  } catch {
    return null
  }
}

const live = (lock: SliceLock) => startOf(lock.pid) === lock.start
const isMine = (lock: SliceLock, taskId: string) => {
  const self = me()
  return lock.pid === self.pid && lock.start === self.start && lock.home === self.home && lock.task === taskId
}

/** Who else holds slice `index` on this host: a running Seti's other agent, or null. */
export function lockHolder(index: number, taskId: string): SliceLock | null {
  const lock = readLock(fileOf(index))
  return lock === null || isMine(lock, taskId) || !live(lock) ? null : lock
}

/** Moves a dead Seti's mark aside; a live one put back, so two takers never both win. */
function clearStale(file: string): void {
  const aside = `${file}.${String(process.pid)}.stale`
  try {
    fs.renameSync(file, aside)
  } catch {
    return
  }
  const moved = readLock(aside)
  if (moved !== null && live(moved)) {
    try {
      fs.linkSync(aside, file)
    } catch {
      // A third taker wrote a mark first; its mark stands.
    }
  }
  fs.rmSync(aside, { force: true })
}

/** Marks slice `index` for the agent of this Seti; false while a running process holds it. */
export function takeLock(index: number, agent: { id: string; title: string }): boolean {
  const file = fileOf(index)
  const body = JSON.stringify({ ...me(), task: agent.id, title: agent.title })
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, body, { flag: 'wx', mode: 0o600 })
      return true
    } catch {
      const lock = readLock(file)
      if (lock !== null && isMine(lock, agent.id)) {
        return true
      }
      if (lock !== null && live(lock)) {
        return false
      }
      clearStale(file)
    }
  }
  return false
}

/** Drops this Seti's mark on slice `index` for the agent, if it holds it. */
export function releaseLock(index: number, taskId: string): void {
  const file = fileOf(index)
  const lock = readLock(file)
  if (lock !== null && isMine(lock, taskId)) {
    fs.rmSync(file, { force: true })
  }
}
