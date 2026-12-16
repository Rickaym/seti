import { loadGate } from '../dreams/gates.js'
import { localDate, nightAt, nightWindow } from '../dreams/window.js'
import { errorText } from '../error-text.js'
import { runJob } from '../heap-watch.js'
import { sweepNights } from '../store/clone-sweep.js'
import { storageSettings } from '../store/storage.js'
import { todayZone } from '../team-active.js'
import { sweptAgents } from './clone-places.js'
import { sweepClones } from './clone-sweep.js'
import { pruneDockerWeekly } from './docker-prune.js'
import { sweepRebuildable } from './rebuildable.js'
import { moveIdleAgents } from './root-moves.js'
import { sweepRoots } from './root-sweep.js'
import { DAY_MS } from './uses.js'

/** `clone_sweep_time`: the longest one night's run goes; what it misses goes first next night. */
const NIGHT_RUN_MS = 60 * 60_000
/** `clean_window`: the local hours of Seti's zone the nightly clean runs in. */
const CLEAN_WINDOW = { start: '01:00', end: '05:00' }

/** The share of what is left of the deadline the clones get first, so neither step starves. */
const CLONE_SHARE = 2 / 3

/** The agents in a different order each night, so a deadline never leaves the same ones last. */
function rotated<T>(items: readonly T[], night: string): T[] {
  const shift = items.length === 0 ? 0 : Math.floor(Date.parse(night) / DAY_MS) % items.length
  return [...items.slice(shift), ...items.slice(0, shift)]
}

/** Removes each covered agent's rebuildable folders unused for a week, until the deadline. */
async function sweepAllRebuildable(night: string, deadline: number, now: () => number): Promise<void> {
  for (const task of rotated(await sweptAgents(), night)) {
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
 * then agents' roots, the finished clones within their share, the rebuildable folders, and once
 * a week Docker's unused images.
 */
async function runNight(night: string, until: number, windowEnd: number, now: () => number): Promise<void> {
  const claimed = await sweepNights.begin(night, new Date(until).toISOString())
  if (claimed === null) {
    return
  }
  const deadline = Math.min(Date.parse(claimed), windowEnd)
  await moveIdleAgents({ deadline, now })
  await sweepRoots({ night, deadline, now })
  const clonesUntil = now() + Math.max(0, Math.floor((deadline - now()) * CLONE_SHARE))
  const outcome = await sweepClones({ night, deadline: clonesUntil, now })
  await sweepAllRebuildable(night, deadline, now)
  if (now() < deadline) {
    await pruneDockerWeekly(night, now())
  }
  await sweepNights.end(night, outcome.cut)
}

/**
 * Tonight's run of Storage's nightly clean, when its switch is on, the hour is in
 * `clean_window` of Seti's zone and the host's load is under the load gate. Dreaming has no say.
 */
export async function nightlyClean(now: () => number = Date.now): Promise<void> {
  if (!(await storageSettings.get()).nightly || loadGate() !== null) {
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

async function inTurn(name: string, run: () => Promise<void>): Promise<void> {
  cleaning ??= runJob(name, run)
    .catch((e: unknown) => {
      process.stderr.write(`storage: the nightly clean stopped: ${errorText(e)}\n`)
    })
    .finally(() => {
      cleaning = null
    })
  return cleaning
}

/** Tonight's run, or the run going already; each hourly tick waits for it after the idle clean. */
export async function runNightlyClean(): Promise<void> {
  return inTurn('storage nightly clean', async () => nightlyClean())
}

/**
 * Sweeps agents' roots and finished clones now, as when a disk goes under Seti's floor, counted
 * as today's night, unless a run is going already. The floor and a busy host do not hold it.
 */
export async function cleanNow(at = Date.now()): Promise<void> {
  const night = localDate(new Date(at), await todayZone())
  const deadline = at + NIGHT_RUN_MS
  void inTurn(`storage nightly clean ${night} disk floor`, async () => {
    await sweepRoots({ night, deadline })
    await sweepClones({ night, deadline })
  })
}
