import fs from 'node:fs'
import path from 'node:path'
import type { UpgradeStage, UpgradeVerification } from '@seti/shared'
import { z } from 'zod'
import { SETI_HOME } from '../config.js'
import { redactSecrets } from '../scrub.js'

/** Where Update keeps its run; scripts/upgrade-unit.sh writes `log` and `exit` beside run.json. */
const DIR = path.join(SETI_HOME, 'upgrade')
const RUN_FILE = path.join(DIR, 'run.json')
const LOG_FILE = path.join(DIR, 'log')
const EXIT_FILE = path.join(DIR, 'exit')
/** Written by install.sh where it checks the download, and only there; see upgrade-unit.sh. */
const VERIFIED_FILE = path.join(DIR, 'verified')
const VERIFICATIONS: readonly UpgradeVerification[] = ['attestation', 'checksum', 'earlier']
/** Only the end of the log is read, so a long one never fills memory. */
const LOG_READ_MAX = 64 * 1024
const TAIL_LINES = 30
const LINE_CHARS = 300
/** Colour codes, which the scripts print only to a terminal. */
const ANSI = new RegExp(String.raw`\u001b\[[0-9;]*m`, 'gu')

const version = z.string().regex(/^\d+\.\d+\.\d+$/)

const storedRun = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/),
  from: version,
  to: version,
  started_at: z.string(),
  ended: z
    .object({
      outcome: z.enum(['succeeded', 'failed', 'lost']),
      running: version.nullable(),
      ended_at: z.string(),
      exit: z.number().int().nullable(),
      verification: z.enum(['attestation', 'checksum', 'earlier']).nullable(),
    })
    .nullable(),
})

/** The last upgrade Update started, as run.json keeps it across restarts. */
export type StoredRun = z.infer<typeof storedRun>
export type RunEnd = NonNullable<StoredRun['ended']>

/** The `==> ` lines `seti upgrade` prints for each step, as the steps the page shows. */
const STAGES: readonly [RegExp, UpgradeStage][] = [
  [/^==> Fetching Seti /, 'downloading'],
  [/^==> Installing its dependencies/, 'installing'],
  [/^==> Backing up the database/, 'backing_up'],
  [/^==> Restarting/, 'restarting'],
  [/^==> Checking that it runs/, 'checking'],
]

export function readRun(): StoredRun | null {
  try {
    const parsed = storedRun.safeParse(JSON.parse(fs.readFileSync(RUN_FILE, 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Replaces run.json in one rename, owner-only, so a reader never sees half of it. */
export function writeRun(run: StoredRun): void {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
  const temp = `${RUN_FILE}.${String(process.pid)}`
  fs.writeFileSync(temp, `${JSON.stringify(run)}\n`, { mode: 0o600 })
  fs.renameSync(temp, RUN_FILE)
}

/** Starts a new run: the last one's log and exit status go, its run.json is replaced. */
export function beginRun(run: StoredRun): void {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
  fs.rmSync(EXIT_FILE, { force: true })
  fs.rmSync(VERIFIED_FILE, { force: true })
  fs.writeFileSync(LOG_FILE, '', { mode: 0o600 })
  writeRun(run)
}

/** The unit script's exit status, or null while it has not written one. */
export function readExit(): number | null {
  try {
    const text = fs.readFileSync(EXIT_FILE, 'utf8').trim()
    return /^\d{1,3}$/.test(text) ? Number(text) : null
  } catch {
    return null
  }
}

/** The end of the run's output, at most LOG_READ_MAX bytes. */
export function readLog(): string {
  let fd: number | null = null
  try {
    fd = fs.openSync(LOG_FILE, 'r')
    const size = fs.fstatSync(fd).size
    const length = Math.min(size, LOG_READ_MAX)
    const buffer = Buffer.alloc(length)
    fs.readSync(fd, buffer, 0, length, size - length)
    return buffer.toString('utf8')
  } catch {
    return ''
  } finally {
    if (fd !== null) {
      fs.closeSync(fd)
    }
  }
}

/** The last step the output reached; null before the first. */
export function stageOf(log: string): UpgradeStage | null {
  let stage: UpgradeStage | null = null
  for (const line of log.split('\n')) {
    stage = STAGES.find(([pattern]) => pattern.test(line.trim()))?.[1] ?? stage
  }
  return stage
}

/** How install.sh checked the download, from the file only it writes; null when absent or unknown. */
export function readVerification(): UpgradeVerification | null {
  try {
    const text = fs.readFileSync(VERIFIED_FILE, 'utf8').trim()
    return VERIFICATIONS.find((value) => value === text) ?? null
  } catch {
    return null
  }
}

/** The last lines of the output as plain ASCII, with anything that looks like a secret redacted. */
export function logTail(log: string): string[] {
  return log
    .split('\n')
    .map((line) =>
      redactSecrets(line.replaceAll(ANSI, ''))
        .replace(/[^\x20-\x7e]/gu, '')
        .trimEnd()
        .slice(0, LINE_CHARS),
    )
    .filter((line) => line.trim() !== '')
    .slice(-TAIL_LINES)
}
