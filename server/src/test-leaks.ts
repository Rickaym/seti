import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { redactSecrets } from './scrub.js'

/** Names the test run in the environment of every process a test starts, and so its children. */
export const RUN_MARKER = 'LEAK_GUARD_RUN'
/** Names the test file that was running when a process started. */
export const FILE_MARKER = 'LEAK_GUARD_FILE'

const GRACE_MS = 5000
const POLL_MS = 100

export interface Leak {
  pid: number
  file: string
  cwd: string
  command: string
}

/** The short form of a run's id that names its temp folders, `seti-test-<tag>-...`. */
export const runTag = (runId = process.env[RUN_MARKER] ?? '') => runId.slice(0, 8)

/** Marks this run so every process it starts can be found again; returns the run's id. */
export function markRun(): string {
  const id = randomUUID()
  process.env[RUN_MARKER] = id
  return id
}

/** Marks the processes started from here on as started by this test file or helper. */
export function markFile(name: string): void {
  process.env[FILE_MARKER] = name
}

/** The run's marker entries, for a process started with an environment built from scratch. */
export function markerEnv(): Record<string, string> {
  const marked = [RUN_MARKER, FILE_MARKER].flatMap((key) => {
    const value = process.env[key]
    return value === undefined ? [] : [[key, value] as const]
  })
  return Object.fromEntries(marked)
}

const read = (file: string) => {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function environ(pid: string): Map<string, string> {
  const entries = (read(`/proc/${pid}/environ`) ?? '').split('\0').map((entry) => {
    const at = entry.indexOf('=')
    return [entry.slice(0, at), entry.slice(at + 1)] as const
  })
  return new Map(entries)
}

/**
 * Whether a process belongs to the run: by its marker, or, for a set-id program such as ssh-agent
 * whose environment cannot be read, by a path in its command line under the run's temp folders.
 */
function ofRun(pid: string, env: Map<string, string>, runId: string): boolean {
  if (env.has(RUN_MARKER)) {
    return env.get(RUN_MARKER) === runId
  }
  const unreadable = read(`/proc/${pid}/environ`) === null
  return unreadable && (read(`/proc/${pid}/cmdline`) ?? '').includes(`/seti-test-${runTag(runId)}-`)
}

/** The parent pid from /proc stat, read after the name since a name may hold spaces. */
function parentOf(pid: string): number | null {
  const stat = read(`/proc/${pid}/stat`)
  const fields = stat?.slice(stat.lastIndexOf(')') + 2).split(' ')
  return fields === undefined ? null : Number(fields[1])
}

/**
 * Live processes that carry this run's marker. The runner and its direct children (test workers
 * and build helpers) are left out; anything a test started is a grandchild or an orphan.
 */
export function leakedProcesses(runId: string, runner = process.pid): Leak[] {
  const leaks: Leak[] = []
  for (const pid of fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    const env = environ(pid)
    if (Number(pid) === runner || !ofRun(pid, env, runId) || parentOf(pid) === runner) {
      continue
    }
    let cwd = ''
    try {
      cwd = fs.readlinkSync(`/proc/${pid}/cwd`)
    } catch {
      // Gone, or not ours to read.
    }
    const command = redactSecrets((read(`/proc/${pid}/cmdline`) ?? '').split('\0').join(' ').trim())
    leaks.push({ pid: Number(pid), file: env.get(FILE_MARKER) ?? 'no test file', cwd, command })
  }
  return leaks
}

/**
 * Waits a moment for the run's processes to end, then kills those left by their exact pid and
 * returns them. Only processes carrying this run's id are ever signalled.
 */
export async function reapLeaks(runId: string, graceMs = GRACE_MS, runner = process.pid): Promise<Leak[]> {
  const until = Date.now() + graceMs
  let leaks = leakedProcesses(runId, runner)
  while (leaks.length > 0 && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    leaks = leakedProcesses(runId, runner)
  }
  for (const leak of leaks) {
    try {
      process.kill(leak.pid, 'SIGKILL')
    } catch {
      // Ended on its own.
    }
  }
  return leaks
}

/** Fails the run with every leaked process and the test file that started it. */
export function failOnLeaks(leaks: readonly Leak[]): void {
  if (leaks.length === 0) {
    return
  }
  const lines = leaks.map((leak) => `  ${leak.file}: pid ${String(leak.pid)} in ${leak.cwd}: ${leak.command}`)
  const count = `${String(leaks.length)} process${leaks.length === 1 ? '' : 'es'}`
  throw new Error(`${count} outlived the tests that started them; each was killed:\n${lines.join('\n')}`)
}
