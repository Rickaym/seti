import { DELEGATE_LIMITS, WORKER_LIMITS, type Task } from '@seti/shared'
import { tasks } from '../db.js'
import { HttpError } from '../http.js'
import { delegates } from '../store/delegates.js'
import { workerBudget } from '../worker-budget.js'

const HOUR_MS = 60 * 60 * 1000

const refuse = (reason: string) => new HttpError(409, reason)

/** Starts under way, by caller, which count as running until they return. */
const starting = new Map<string, number>()
let checks: Promise<unknown> = Promise.resolve()

const startingFor = (callerId: string | null) =>
  callerId === null ? [...starting.values()].reduce((sum, n) => sum + n, 0) : (starting.get(callerId) ?? 0)

const runningFor = async (callerId: string | null) => (await delegates.running(callerId)) + startingFor(callerId)

/** At Seti control Self: at most `live` unarchived workers and `perHour` starts an hour. */
async function checkWorkerLimits(caller: Task): Promise<void> {
  const { live, perHour } = WORKER_LIMITS
  if ((await delegates.live(caller.id)) + startingFor(caller.id) >= live) {
    throw refuse(`You have ${String(live)} workers that are not archived; archive the ones you are done with`)
  }
  const since = new Date(Date.now() - HOUR_MS).toISOString()
  if ((await delegates.startedSince(caller.id, since)) + startingFor(caller.id) >= perHour) {
    throw refuse(`You started ${String(perHour)} workers in the last hour; wait before starting another`)
  }
}

/** The refusal of a start by an agent another agent started. */
export const STARTED_BY_AGENT =
  'Another agent started you, so you cannot start agents; do the work yourself or ask the user'

/** The refusal of a start by an agent whose Workers switch is off. */
export const WORKERS_OFF =
  "Workers are off for you, so you cannot start Seti agents; use your runtime's own subagents, or ask the " +
  'user to turn Workers on in your access'

/**
 * Refuses an agent's start of another agent past the limits: none by an agent another agent
 * started or whose Workers switch is off, `running` running per caller and `install` in all,
 * `budgetUsd` a day per caller, and at Seti control Self the worker limits.
 */
async function checkDelegateLimits(callerId: string): Promise<void> {
  const caller = await tasks.get(callerId)
  if (caller !== undefined && caller.delegated_by !== null) {
    throw refuse(STARTED_BY_AGENT)
  }
  if (caller?.workers !== true) {
    throw new HttpError(403, WORKERS_OFF)
  }
  if (caller.seti_control === 'self') {
    await checkWorkerLimits(caller)
  }
  const { running, install } = DELEGATE_LIMITS
  if ((await runningFor(callerId)) >= running) {
    throw refuse(`You have ${String(running)} agents running already; wait for one to end`)
  }
  if ((await runningFor(null)) >= install) {
    throw refuse(`${String(install)} agents that agents started are running on this Seti; wait for one to end`)
  }
  const { effective, spent_usd } = await workerBudget(callerId)
  if (spent_usd !== null && spent_usd >= effective) {
    throw refuse(
      `Your workers have cost $${String(effective)} or more in the last 24 hours ($${spent_usd.toFixed(2)}). The user can change your worker budget in agent settings under Session.`,
    )
  }
}

/**
 * Checks the limits one start at a time and counts this start as running until `start` returns,
 * so calls made at once cannot all pass the same count.
 */
export async function withinDelegateLimits<T>(callerId: string, start: () => Promise<T>): Promise<T> {
  const checked = checks.then(async () => {
    await checkDelegateLimits(callerId)
    starting.set(callerId, startingFor(callerId) + 1)
  })
  checks = checked.catch(() => undefined)
  await checked
  try {
    return await start()
  } finally {
    const left = startingFor(callerId) - 1
    if (left > 0) {
      starting.set(callerId, left)
    } else {
      starting.delete(callerId)
    }
  }
}
