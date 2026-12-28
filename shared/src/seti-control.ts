import { z } from 'zod'
import { DELEGATE_LIMITS, WORKER_LIMITS } from './crew.js'

/**
 * How far an agent's seti tools reach: off gives only its own status, working directory and file
 * handoffs, self acts on the agent itself and reads Seti, full acts on Seti as the EA does. Only
 * the user changes it. Starting workers takes the agent's Workers switch besides.
 */
export const SETI_CONTROL_LEVELS = ['off', 'self', 'full'] as const
export type SetiControlLevel = (typeof SETI_CONTROL_LEVELS)[number]

/** New agents act on themselves; Full stays an explicit choice of the user. */
export const DEFAULT_SETI_CONTROL: SetiControlLevel = 'self'

export const setiControlLevel = z.enum(SETI_CONTROL_LEVELS)

export const SETI_CONTROL_LABELS: Record<SetiControlLevel, string> = {
  off: 'Off',
  self: 'Self',
  full: 'Full',
}

const WORKER_CAPS =
  `up to ${String(DELEGATE_LIMITS.running)} running, ${String(WORKER_LIMITS.live)} kept, ` +
  `${String(WORKER_LIMITS.perHour)} an hour at Self. Set the rolling 24-hour budget in Session`

/** What each level lets the agent do, for the access dialog and notes. */
export const SETI_CONTROL_HINTS: Record<SetiControlLevel, string> = {
  off: 'Only its status line and file handoffs',
  self: 'Acts on itself and reads Seti',
  full: 'Runs Seti actions like the EA',
}

/** What the Workers switch does, for its tooltip. */
export const WORKERS_HINT =
  `Lets it start its own Seti agents on any model, ${WORKER_CAPS}. Off, it uses only its runtime's own ` +
  'subagents; workers it already started keep running and it can still reach them.'

/** Why the Workers switch does nothing at Seti control Off. */
export const WORKERS_NEED_CONTROL = 'Workers need Seti control Self or Full'

/** Why a worker's Workers switch does nothing: an agent another agent started never starts one. */
export const WORKER_STARTS_NONE = 'Started by an agent, so it cannot start agents'

/** Why an agent at Seti control Self or Full cannot start agents with its Workers switch off. */
export const STARTS_NONE_WORKERS_OFF = 'Cannot start agents while Workers is off'

/** Why an agent cannot start agents at its Seti control level, or null when it can or Off says so. */
export function startsNoAgentsNote(task: {
  seti_control: SetiControlLevel
  workers: boolean
  delegated_by: string | null
}): string | null {
  if (task.seti_control === 'off') {
    return null
  }
  if (task.delegated_by !== null) {
    return WORKER_STARTS_NONE
  }
  return task.workers ? null : STARTS_NONE_WORKERS_OFF
}
