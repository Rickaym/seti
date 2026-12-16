import { loadGate } from '../dreams/gates.js'
import { localDate, nightAt, nightWindow } from '../dreams/window.js'
import { errorText } from '../error-text.js'
import { runJob } from '../heap-watch.js'
import { sweepNights } from '../store/clone-sweep.js'
import { storageSettings } from '../store/storage.js'
import { todayZone } from '../team-active.js'
import { sweptAgents } from './clone-places.js'
import { sweepClones } from './clone-sweep.js'
import { sweepRebuildable } from './rebuildable.js'
import { moveIdleAgents } from './root-moves.js'
import { sweepRoots } from './root-sweep.js'

/** `clone_sweep_time`: the longest one night's run goes; what it misses goes first next night. */
const NIGHT_RUN_MS = 60 * 60_000
/** `clean_window`: the local hours of Seti's zone the nightly clean runs in. */
const CLEAN_WINDOW = { start: '01:00', end: '05:00' }

/** Removes each covered agent's rebuildable folders unused for a week, until the deadline. */
async function sweepAllRebuildable(night: string, deadline: number, now: () => number): Promise<void> {
  for (const task of await sweptAgents()) {
    if (now() >= deadline) {
      return
    }
    await sweepRebuildable(task, night).catch((e: unknown) => {
      process.stderr.write(`storage: the nightly clean left ${task.id} as it was: ${errorText(e)}\n`)
    })
  }
}

/**
 * One night's run, to the deadline its first start set: idle agents' moves into roots first,
 * then agents' roots, their rebuildable folders and the finished clones.
 */
async function runNight(night: string, until: number, windowEnd: number, now: () => number): Promise<void> {
  const claimed = await sweepNights.begin(night, new Date(until).toISOString())
  if (claimed === null) {
    return
  }
  const deadline = Math.min(Date.parse(claimed), windowEnd)
  await moveIdleAgents({ deadline, now })
  await sweepRoots({ night, deadline, now })
  await sweepAllRebuildable(night, deadline, now)
  const outcome = await sweepClones({ night, deadline, now })
  await sweepNights.end(night, outcome.cut)
}

/**
 * Tonight's run of Storage's nightly clean, when the automatic clean is on, the hour is in
 * `clean_window` of Seti's zone and the host's load is under the load gate. Dreaming has no say.
 */
export async function nightlyClean(now: () => number = Date.now): Promise<void> {
  if (!(await storageSettings.get()).enabled || loadGate() !== null) {
    return
  }
  const setting = { ...CLEAN_WINDOW, zone: await todayZone() }
  const at = now()
  const night = nightAt(new Date(at), setting)
  if (night === null) {
    return
  }
  const end = nightWindow(night, setting).end.getTime()
  await runNight(night, Math.min(at + NIGHT_RUN_MS, end), end, now)
}

let cleaning: Promise<void> | null = null

function inTurn(name: string, run: () => Promise<void>): void {
  cleaning ??= runJob(name, run)
    .catch((e: unknown) => {
      process.stderr.write(`storage: the nightly clean stopped: ${errorText(e)}\n`)
    })
    .finally(() => {
      cleaning = null
    })
}

/** Starts tonight's run in the background unless one runs already; each hourly tick asks. */
export function startNightlyClean(): void {
  inTurn('storage nightly clean', async () => nightlyClean())
}

/**
 * Sweeps agents' roots and finished clones now, as when a disk goes under Seti's floor, counted
 * as today's night, unless a run is going already. The floor and a busy host do not hold it.
 */
export async function cleanNow(at = Date.now()): Promise<void> {
  const night = localDate(new Date(at), await todayZone())
  const deadline = at + NIGHT_RUN_MS
  inTurn(`storage nightly clean ${night} disk floor`, async () => {
    await sweepRoots({ night, deadline })
    await sweepClones({ night, deadline })
  })
}
