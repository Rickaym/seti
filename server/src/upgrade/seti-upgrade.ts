import { randomUUID } from 'node:crypto'
import type { SetiRelease, SetiUpdate, SetiUpgradeRun, SetiUpgradeStatus, UpgradeVerification } from '@seti/shared'
import { audit } from '../audit.js'
import { SETI_SOURCE_DIR } from '../config.js'
import { errorText } from '../error-text.js'
import { HttpError } from '../http.js'
import { compareVersions } from '../release/version.js'
import { isRunning, mirroredAgents } from '../session-mirror.js'
import { freshUpdate, lastUpdate, READ_MAX_AGE_MS } from '../update-check.js'
import {
  beginRun,
  logTail,
  readExit,
  readLog,
  readRun,
  stageOf,
  readVerification,
  writeRun,
  type RunEnd,
  type StoredRun,
} from './run-state.js'
import { runningRelease, startUnit, unitActive, upgradeUnavailable } from './runner.js'

/** A check older than this never names the release to install; Seti checks again first. */
const CHECK_MAX_AGE_MS = 15 * 60_000
/** How often a Seti with an unfinished run looks for how it ended. */
const WATCH_MS = 5_000

/** A POST is between its checks and the unit's start; a second one is refused. */
let busy = false
/** run.json names a run whose unit is not up yet, so it is not lost. */
let launching = false
let settling: Promise<StoredRun | null> | null = null
let watcher: ReturnType<typeof setInterval> | undefined

/** How the audit names the check of the download. */
const VERIFIED: Readonly<Record<UpgradeVerification, string>> = {
  attestation: 'verified against its build attestation',
  checksum: 'checksum only',
  earlier: 'verified when an earlier attempt downloaded it',
}

const runningTurns = () => mirroredAgents().filter(isRunning).length

function endOf(run: StoredRun, exit: number | null): RunEnd {
  const running = runningRelease()?.version ?? null
  const facts = { running, ended_at: new Date().toISOString(), exit, verification: readVerification() }
  if (exit === null) {
    return { outcome: 'lost', ...facts }
  }
  return { outcome: exit === 0 && running === run.to ? 'succeeded' : 'failed', ...facts }
}

function summaryOf(run: StoredRun, end: RunEnd): string {
  switch (end.outcome) {
    case 'succeeded':
      return `Seti upgraded from ${run.from} to ${run.to}`
    case 'failed':
      return `Seti did not upgrade to ${run.to}; Seti ${end.running ?? 'of an unknown version'} runs`
    case 'lost':
      return `The upgrade to Seti ${run.to} stopped without saying how it ended`
  }
}

async function recordEnd(run: StoredRun, end: RunEnd): Promise<StoredRun> {
  const ended = { ...run, ended: end }
  writeRun(ended)
  const log = readLog()
  const { verification } = end
  await audit.record({
    actor: 'system',
    kind: 'system.upgrade_ended',
    subject_type: 'system',
    subject_id: run.id,
    summary: `${summaryOf(run, end)}; ${verification === null ? 'verification not recorded' : VERIFIED[verification]}`,
    detail: {
      from: run.from,
      to: run.to,
      outcome: end.outcome,
      running: end.running,
      exit: end.exit,
      stage: stageOf(log),
      verification,
    },
  })
  return ended
}

/** Records how an unfinished run ended once its unit wrote its exit status or is gone. */
async function settle(): Promise<StoredRun | null> {
  const run = readRun()
  if (run?.ended !== null || launching) {
    return run
  }
  let exit = readExit()
  if (exit === null) {
    if (await unitActive()) {
      return run
    }
    exit = readExit()
  }
  return recordEnd(run, endOf(run, exit))
}

/** The last run, settled first; one settle at a time, so an end is audited once. */
async function settled(): Promise<StoredRun | null> {
  settling ??= settle().finally(() => {
    settling = null
  })
  return settling
}

function viewOf(run: StoredRun): SetiUpgradeRun {
  const log = readLog()
  const end = run.ended
  return {
    id: run.id,
    from: run.from,
    to: run.to,
    started_at: run.started_at,
    stage: stageOf(log),
    verification: end === null ? readVerification() : end.verification,
    outcome: end?.outcome ?? 'running',
    running: end?.running ?? null,
    ended_at: end?.ended_at ?? null,
    log_tail: end === null || end.outcome === 'succeeded' ? [] : logTail(log),
  }
}

const newerRelease = (update: SetiUpdate | null): SetiRelease | null =>
  update?.state === 'available' ? update.release : null

/** Whether Update can run, the release it would install, and the last run it started. */
export async function upgradeStatus(): Promise<SetiUpgradeStatus> {
  const run = await settled()
  return {
    unavailable: upgradeUnavailable(),
    release: newerRelease(lastUpdate(SETI_SOURCE_DIR)),
    running_turns: runningTurns(),
    run: run === null ? null : viewOf(run),
  }
}

/** The release a fresh check found, when it is the one the user confirmed and newer than `from`. */
function checkedTarget(update: SetiUpdate, asked: string, from: string): string {
  if (update.state === 'unknown') {
    throw new HttpError(409, `Seti could not check for a newer release: ${update.error ?? 'no answer yet'}`)
  }
  const release = newerRelease(update)
  if (release === null || compareVersions(release.version, from) <= 0) {
    throw new HttpError(409, `No release newer than Seti ${from} is out`)
  }
  if (update.checked_at === null || Date.now() - Date.parse(update.checked_at) > CHECK_MAX_AGE_MS) {
    throw new HttpError(409, 'The update check is too old; open About again so Seti checks once more')
  }
  if (release.version !== asked) {
    throw new HttpError(409, `Seti ${release.version} is the latest release now; read its notes and confirm again`)
  }
  return release.version
}

async function launch(run: StoredRun): Promise<SetiUpgradeRun> {
  launching = true
  try {
    beginRun(run)
    await audit.record({
      actor: 'user',
      kind: 'system.upgrade_started',
      subject_type: 'system',
      subject_id: run.id,
      summary: `Started the upgrade from Seti ${run.from} to ${run.to}`,
      detail: { from: run.from, to: run.to, running_turns: runningTurns() },
    })
    try {
      await startUnit(run.to)
    } catch (e) {
      const ended_at = new Date().toISOString()
      await recordEnd(run, { outcome: 'failed', running: run.from, ended_at, exit: null, verification: null })
      throw new HttpError(500, `Seti could not start the upgrade: ${errorText(e)}`)
    }
  } finally {
    launching = false
  }
  watchUpgrade()
  return viewOf(run)
}

/**
 * Upgrades to the release the server's own check found, which must be the `asked` one the user
 * read: never a version or address from the request. One run at a time.
 */
export async function startUpgrade(asked: string): Promise<SetiUpgradeRun> {
  const unavailable = upgradeUnavailable()
  const from = runningRelease()?.version
  if (unavailable !== null || from === undefined) {
    throw new HttpError(409, unavailable ?? 'Seti does not run from a release')
  }
  if (busy) {
    throw new HttpError(409, 'An upgrade is starting already')
  }
  busy = true
  try {
    const last = await settled()
    if (last !== null && last.ended === null) {
      throw new HttpError(409, `The upgrade to Seti ${last.to} is still running`)
    }
    const to = checkedTarget(await freshUpdate(SETI_SOURCE_DIR, READ_MAX_AGE_MS), asked, from)
    return await launch({ id: randomUUID(), from, to, started_at: new Date().toISOString(), ended: null })
  } finally {
    busy = false
  }
}

/** Looks every few seconds for how an unfinished run ended, until it has; at start and on a start. */
export function watchUpgrade(): void {
  if (watcher !== undefined || readRun()?.ended !== null) {
    return
  }
  watcher = setInterval(() => {
    void settled().then(
      (run) => {
        if (run?.ended !== null) {
          clearInterval(watcher)
          watcher = undefined
        }
      },
      (e: unknown) => {
        process.stderr.write(`upgrade watch: ${errorText(e)}\n`)
      },
    )
  }, WATCH_MS)
  watcher.unref()
}
