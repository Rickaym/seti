import { AsyncLocalStorage } from 'node:async_hooks'
import {
  ANALYTICS_EVENTS,
  ANALYTICS_SURFACES,
  type AnalyticsActor,
  type AnalyticsEventName,
  type AnalyticsProps,
  type AnalyticsRecord,
  type AnalyticsSurface,
  BROWSER_EVENTS,
  type BrowserEventName,
  isLocalOnly,
  isRecord,
} from '@seti/shared'
import { currentRequestSource } from '../access.js'
import { analyticsEvents } from '../store/analytics.js'
import { KEEP_ROWS } from './keep.js'

/** Events held in memory between writes; past this the oldest are dropped. */
const BUFFER_MAX = 2000
const FLUSH_MS = 5000
/** Events one actor may record a minute; a busy or looping agent's excess is dropped and counted. */
export const PER_ACTOR_MINUTE = 120
/** Events the user's client may report a minute, counted apart from the user's other events. */
export const CLIENT_MINUTE = 60
const MINUTE_MS = 60_000
/** The client's own lane, so a chatty browser never crowds out the user's approvals. */
const CLIENT_LANE = 'client'

/** The install's random ids while recording is on, and when it turned on; null while it is off. */
interface Recording {
  install: string
  user: string
  since: number
}

let recording: Recording | null = null
let buffer: AnalyticsRecord[] = []
let dropped = 0
let timer: NodeJS.Timeout | null = null
let minute = 0
const perBucket = new Map<string, number>()
/** When each class of client failure was last kept, so each is kept at most once a minute. */
const errorKept = new Map<string, number>()

const surfaces = new AsyncLocalStorage<AnalyticsSurface>()

const surfaceOf = (value: string | undefined): AnalyticsSurface =>
  ANALYTICS_SURFACES.find((surface) => surface === value) ?? 'none'

/** Runs a request with the surface its client named, so events it causes carry it. */
export const withSurface = async (header: string | undefined, next: () => Promise<void>) =>
  surfaces.run(surfaceOf(header), next)

/** Who causes an event: the request's source, else `outside` for work no request started. */
function actorNow(outside: AnalyticsActor): AnalyticsActor {
  const via = currentRequestSource()?.via
  if (via === undefined) {
    return outside
  }
  return via === 'ea' || via === 'agent' || via === 'mod' ? via : 'user'
}

/** Counts the event against its bucket's minute; false once the bucket passed its cap. */
function withinRate(bucket: string, cap: number): boolean {
  const now = Math.floor(Date.now() / MINUTE_MS)
  if (now !== minute) {
    minute = now
    perBucket.clear()
  }
  const count = (perBucket.get(bucket) ?? 0) + 1
  perBucket.set(bucket, count)
  return count <= cap
}

async function flush(): Promise<void> {
  const batch = buffer
  buffer = []
  try {
    await analyticsEvents.insert(batch)
    await analyticsEvents.trimRows(KEEP_ROWS)
  } catch (e) {
    dropped += batch.length
    process.stderr.write(
      `analytics: dropped ${String(batch.length)} events: ${e instanceof Error ? e.name : 'error'}\n`,
    )
  }
}

function schedule(): void {
  timer ??= setTimeout(() => {
    timer = null
    void flush()
  }, FLUSH_MS)
  timer.unref()
}

/** Starts or stops recording; stopping drops what the buffer still holds. */
export function setRecording(ids: Recording | null): void {
  recording = ids
  if (ids === null) {
    buffer = []
  }
}

/** Writes what the buffer holds now, as at shutdown or before a read of the newest events. */
export async function flushAnalytics(): Promise<void> {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
  if (buffer.length > 0) {
    await flush()
  }
}

/** Events dropped since the server started: a full buffer, a failed write or a cap. */
export const droppedAnalytics = () => dropped

/** Counts an event lost on the way to `track`, such as by a hook that failed. */
export const countDropped = () => {
  dropped += 1
}

interface TrackOptions {
  /** The actor of work no request started; `system` unless named. */
  outside?: AnalyticsActor
  /** When the event happened; now unless a client said how long ago. */
  at?: number
  /** A per-minute bucket of the actor's own apart from its other events, and its cap. */
  lane?: { name: string; cap: number }
  /** The caller knows the event is about security, so it never leaves the install (ANL-12). */
  local?: boolean
}

/** Whether events are recorded now. */
export const isRecording = () => recording !== null

/** Buffers one event if it fits the catalogue and its bucket's cap; true when it was kept. */
function record(event: AnalyticsEventName, props: unknown, options: TrackOptions): boolean {
  if (recording === null) {
    return false
  }
  const parsed = ANALYTICS_EVENTS[event].safeParse(props)
  const actor = actorNow(options.outside ?? 'system')
  const key = options.lane === undefined ? actor : `${actor}:${options.lane.name}`
  if (!parsed.success || !withinRate(key, options.lane?.cap ?? PER_ACTOR_MINUTE)) {
    dropped += 1
    return false
  }
  if (buffer.length >= BUFFER_MAX) {
    buffer.shift()
    dropped += 1
  }
  buffer.push({
    event,
    distinct_id: recording.user,
    timestamp: new Date(options.at ?? Date.now()).toISOString(),
    local_only: options.local === true || isLocalOnly(event, parsed.data),
    properties: {
      ...parsed.data,
      install: recording.install,
      surface: surfaces.getStore() ?? 'none',
      actor,
    },
  })
  schedule()
  return true
}

/**
 * Records one catalogue event while recording is on, and never throws, waits or fails the
 * action. An event that does not fit the catalogue, or is past its actor's cap a minute, is
 * dropped and counted (ANL-3, ANL-6, ANL-7).
 */
export function track<N extends AnalyticsEventName>(
  event: N,
  props: AnalyticsProps<N>,
  options: Pick<TrackOptions, 'outside' | 'lane' | 'local'> = {},
): void {
  record(event, props, options)
}

const isBrowserEvent = (event: string): event is BrowserEventName =>
  (BROWSER_EVENTS as readonly string[]).includes(event)

/** A client failure of a class already kept this minute is dropped, whatever the client sends. */
function firstErrorThisMinute(event: BrowserEventName, props: unknown): boolean {
  const kind = event === 'client_error' && isRecord(props) && typeof props.class === 'string' ? props.class : null
  const now = Date.now()
  if (kind === null) {
    return true
  }
  if (now - (errorKept.get(kind) ?? -MINUTE_MS) < MINUTE_MS) {
    return false
  }
  errorKept.set(kind, now)
  return true
}

/**
 * Records one event the user's client reported, checked against the catalogue like the server's
 * own. A name that is not a browser event, an event dated before recording last turned on, and a
 * failure class already kept this minute are dropped and counted; the rest count in the client's
 * own bucket (ANL-10).
 */
export function trackFromClient(event: string, props: unknown, agoMs: number): boolean {
  if (recording === null) {
    return false
  }
  const at = Date.now() - agoMs
  if (!isBrowserEvent(event) || at < recording.since || !firstErrorThisMinute(event, props)) {
    dropped += 1
    return false
  }
  return record(event, props, { at, lane: { name: CLIENT_LANE, cap: CLIENT_MINUTE } })
}
