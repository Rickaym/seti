import { analyticsEvents } from '../store/analytics.js'

const DAY_MS = 24 * 60 * 60 * 1000
/** `analytics_keep`: events older than this, or past this many, are dropped oldest first. */
const KEEP_DAYS = 30
export const KEEP_ROWS = 200_000

/** Drops events past the age limit, then the oldest beyond the row limit. */
export async function pruneAnalytics(at: Date = new Date()): Promise<void> {
  await analyticsEvents.pruneBefore(new Date(at.getTime() - KEEP_DAYS * DAY_MS).toISOString())
  await analyticsEvents.trimRows(KEEP_ROWS)
}
