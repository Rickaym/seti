import { audit } from './audit.js'
import { inBackground } from './background.js'
import { tasks } from './db.js'
import { retryLastPrompt } from './dropped-prompt.js'
import { errorText } from './error-text.js'
import { asContinue } from './limit-wait.js'
import { reportTurnEnd } from './runner.js'
import { limitWaits, type LimitWaitRow } from './store/limit-waits.js'
import { inLane } from './task-lane.js'
import { noteSetiContinue } from './turn-origin.js'

/**
 * How continues are spread out: a few agents a little apart, then a pause before the next few,
 * so agents that share a plan do not hit its fresh window in the same second.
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

/** Continues the agents due now, the longest waiting first, one group of the pace at a time. */
export async function continueDue(pace: LimitPace = LIMIT_PACE, at = Date.now()): Promise<number> {
  const due = await limitWaits.due(new Date(at).toISOString(), pace.group)
  for (const [index, row] of due.entries()) {
    if (index > 0) {
      await (pace.wait ?? pause)(pace.staggerMs)
    }
    try {
      await continueOne(row, Date.now())
    } catch (e) {
      process.stderr.write(`limit wait: task ${row.task_id}: ${errorText(e)}\n`)
    }
  }
  return due.length
}

let busy = false

/** Looks for agents due every tick; the first look comes a tick after start, never at once. */
export function startLimitWaker(pace: LimitPace = LIMIT_PACE): void {
  setInterval(() => {
    if (busy) {
      return
    }
    busy = true
    inBackground('limit waits', async () =>
      continueDue(pace).finally(() => {
        busy = false
      }),
    )
  }, pace.tickMs).unref()
}
