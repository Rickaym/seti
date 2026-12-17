import type { AnalyticsInput, AnalyticsState } from '@seti/shared'
import { audit } from '../audit.js'
import { ANALYTICS_FORBIDDEN } from '../config.js'
import { now } from '../db.js'
import { refuseDelegates } from '../ea-guard.js'
import { HttpError } from '../http.js'
import { analyticsEvents, analyticsSettings } from '../store/analytics.js'
import { droppedAnalytics, flushAnalytics, setRecording } from './track.js'

const DAY_MS = 24 * 60 * 60 * 1000
/** `analytics_keep`: events older than this, or past this many, are dropped oldest first. */
const KEEP_DAYS = 30
const KEEP_ROWS = 200_000
const RECENT = 20

const WHAT = 'see or change usage analytics'

/** Whether events are recorded: the user's switch, unless the operator forbade analytics. */
export const recordingOn = (stored: boolean, forbidden: boolean = ANALYTICS_FORBIDDEN) => stored && !forbidden

/** Reads the switch and starts or stops recording to match it. */
export async function loadAnalytics(): Promise<void> {
  const row = await analyticsSettings.get(now())
  setRecording(recordingOn(row.recording) ? { install: row.install_id, user: row.user_id } : null)
}

export async function analyticsState(): Promise<AnalyticsState> {
  refuseDelegates(WHAT)
  await flushAnalytics()
  const row = await analyticsSettings.get(now())
  return {
    recording: recordingOn(row.recording),
    forbidden: ANALYTICS_FORBIDDEN,
    kept: await analyticsEvents.count(),
    dropped: droppedAnalytics(),
    recent: await analyticsEvents.recent(RECENT),
  }
}

/** Turns recording on or off; only the user does, and never while the operator forbids it. */
export async function changeAnalytics(input: AnalyticsInput): Promise<AnalyticsState> {
  refuseDelegates(WHAT)
  if (input.recording && ANALYTICS_FORBIDDEN) {
    throw new HttpError(409, 'Usage analytics is turned off for this install by SETI_ANALYTICS=off')
  }
  await analyticsSettings.setRecording(input.recording, now())
  await loadAnalytics()
  await audit.record({
    actor: 'user',
    kind: 'system.analytics_changed',
    subject_type: 'system',
    summary: input.recording ? 'Turned on usage analytics' : 'Turned off usage analytics',
    detail: { recording: input.recording },
  })
  return analyticsState()
}

/** Deletes every event kept on this install. */
export async function clearAnalytics(): Promise<AnalyticsState> {
  refuseDelegates(WHAT)
  await flushAnalytics()
  const events = await analyticsEvents.clear()
  await audit.record({
    actor: 'user',
    kind: 'system.analytics_cleared',
    subject_type: 'system',
    summary: `Deleted ${String(events)} recorded usage events`,
    detail: { events },
  })
  return analyticsState()
}

export async function pruneAnalytics(at: Date = new Date()): Promise<void> {
  await analyticsEvents.prune(new Date(at.getTime() - KEEP_DAYS * DAY_MS).toISOString(), KEEP_ROWS)
}
