import { DESK_SUBMISSION_LIMITS as L } from '@seti/shared'
import { HttpError } from './http.js'
import type { SubmissionCounts } from './store/desk-submissions.js'

const HOUR_MS = 3_600_000

/** Why a submission is refused now, and from when its window lets it through again. */
interface Refusal {
  message: string
  retryAt: string | null
}

const after = (first: string | null, windowMs: number) =>
  first === null ? null : new Date(Date.parse(first) + windowMs).toISOString()

/** The first limit the agent's desk reaches with one more submission from this person, or null. */
export function refusalOf(counts: SubmissionCounts): Refusal | null {
  if (counts.mine > 0) {
    return { message: 'Your last submission to this desk still waits; send again once it is answered', retryAt: null }
  }
  if (counts.waiting >= L.waiting) {
    return { message: 'This desk is busy with others waiting; try again in a few minutes', retryAt: null }
  }
  if (counts.person_hour >= L.personHour) {
    return {
      message: `You sent ${String(L.personHour)} to this desk this hour`,
      retryAt: after(counts.person_hour_first, HOUR_MS),
    }
  }
  if (counts.desk_hour >= L.deskHour) {
    return {
      message: `This desk took ${String(L.deskHour)} this hour`,
      retryAt: after(counts.desk_hour_first, HOUR_MS),
    }
  }
  if (counts.desk_day >= L.deskDay) {
    return { message: `This desk took ${String(L.deskDay)} today`, retryAt: after(counts.desk_day_first, 24 * HOUR_MS) }
  }
  return null
}

/** A plain 429 that says when to try again. */
export function refused({ message, retryAt }: Refusal): HttpError {
  if (retryAt === null) {
    return new HttpError(429, message)
  }
  const minutes = Math.max(1, Math.ceil((Date.parse(retryAt) - Date.now()) / 60_000))
  return new HttpError(429, `${message}; try again in ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`)
}
