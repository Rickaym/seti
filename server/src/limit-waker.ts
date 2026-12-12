import { audit } from './audit.js'
import { inBackground } from './background.js'
import { tasks } from './db.js'
import { floorUnder } from './disk-floor.js'
import { releaseDiskWait, type Release } from './disk-release.js'
import { retryLastPrompt } from './dropped-prompt.js'
import { errorText } from './error-text.js'
import { asContinue } from './limit-wait.js'
import { memoryUnder } from './memory-floor.js'
import { reportTurnEnd } from './runner.js'
import { diskWaits } from './store/disk-waits.js'
import { limitWaits, type LimitWaitRow } from './store/limit-waits.js'
import { inLane } from './task-lane.js'
import { noteSetiContinue } from './turn-origin.js'

/**
 * How continues are spread out: a few agents a little apart, then a pause before the next few,
 * so agents that share a plan do not hit its fresh window in the same second, and agents that
 * waited for disk space do not all start writing at once.
 */
export interface LimitPace {
  /** How many agents continue in one go. */
  group: number
  /** The gap between two continues of a group. */
  staggerMs: number
  /** How often Seti looks for agents due, which is the gap between groups. */
  tickMs: number
  /** Waits out a gap; tests pass their own. */
  wait?: (ms: number) => Promise<void>
}

const LIMIT_PACE: LimitPace = { group: 3, staggerMs: 2000, tickMs: 30_000 }

const pause = async (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref()
  })

/** Claims the wait in the agent's lane, so a Stop or a message from the user goes first. */
const claim = async (row: LimitWaitRow, at: string) =>
  inLane(row.task_id, async () => {
    const task = await tasks.get(row.task_id)
    return task?.status === 'waiting' && task.archived_at === null && (await limitWaits.markContinued(task.id, at))
  })

/** Continues one waiting agent as Retry turn does, and records that Seti did it and why. */
async function continueOne(row: LimitWaitRow, at: number): Promise<void> {
  if (!(await claim(row, new Date(at).toISOString()))) {
    return
  }
  const title = (await tasks.get(row.task_id))?.title ?? row.task_id
  noteSetiContinue(row.task_id)
  try {
    await asContinue(row.task_id, async () => retryLastPrompt(row.task_id))
  } catch (e) {
    await limitWaits.clear(row.task_id)
    await reportTurnEnd(row.task_id, 'error', `Could not continue after the usage limit: ${errorText(e)}`)
    throw e
  }
  await audit.record({
    actor: 'system',
    kind: 'task.limit_continued',
    subject_type: 'task',
    subject_id: row.task_id,
    summary: `Continued task "${title}" after its usage limit reset`,
    detail: { title, reason: 'limit_reset', kind: row.kind, resets_at: row.resets_at, continue: row.continues + 1 },
  })
}

/** An agent due to go on: since when, whether the user started it, and how Seti continues it. */
interface Due {
  task_id: string
  since: string
  user: boolean
  go: (at: number) => Promise<Release | undefined>
}

const order = (a: Due, b: Due) => {
  if (a.user !== b.user) {
    return a.user ? -1 : 1
  }
  return a.since === b.since ? a.task_id.localeCompare(b.task_id) : a.since.localeCompare(b.since)
}

/**
 * The agents due now, user-started turns first, then the longest waiting: those whose usage limit
 * reset, and those waiting for room once there is room. Under either floor nothing is due.
 */
async function dueNow(group: number, at: number): Promise<Due[]> {
  if (floorUnder() || memoryUnder()) {
    return []
  }
  const limits = (await limitWaits.due(new Date(at).toISOString(), group)).map((row) => ({
    task_id: row.task_id,
    since: row.since,
    user: false,
    go: async (when: number) => {
      await continueOne(row, when)
      return undefined
    },
  }))
  const disks = (await diskWaits.due(group)).map((row) => ({
    task_id: row.task_id,
    since: row.since,
    user: row.user_turn,
    go: async (when: number) => releaseDiskWait(row.task_id, when),
  }))
  return [...limits, ...disks].sort(order).slice(0, group)
}

/**
 * Continues the agents due now in order, one group of the pace at a time; the group ends early
 * once memory has no room for the next turn. Returns how many it tried.
 */
export async function continueDue(pace: LimitPace = LIMIT_PACE, at = Date.now()): Promise<number> {
  const due = await dueNow(pace.group, at)
  for (const [index, row] of due.entries()) {
    if (index > 0) {
      await (pace.wait ?? pause)(pace.staggerMs)
    }
    try {
      if ((await row.go(Date.now())) === 'full') {
        return index
      }
    } catch (e) {
      process.stderr.write(`waits: task ${row.task_id}: ${errorText(e)}\n`)
    }
  }
  return due.length
}

let busy = false

/** Runs one group now unless one runs, as when the disk has room again; the ticks go on after. */
export function continueNow(pace: LimitPace = LIMIT_PACE): void {
  if (busy) {
    return
  }
  busy = true
  inBackground('waits', async () =>
    continueDue(pace).finally(() => {
      busy = false
    }),
  )
}

/**
 * Looks for agents due every tick, after a usage limit or for room; the first look comes a
 * tick after start, never at once.
 */
export function startLimitWaker(pace: LimitPace = LIMIT_PACE): void {
  setInterval(() => {
    continueNow(pace)
  }, pace.tickMs).unref()
}
