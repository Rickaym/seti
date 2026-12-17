import { AsyncLocalStorage } from 'node:async_hooks'
import {
  ANALYTICS_EVENTS,
  ANALYTICS_SURFACES,
  type AnalyticsActor,
  type AnalyticsEventName,
  type AnalyticsProps,
  type AnalyticsRecord,
  type AnalyticsSurface,
  type BrowserEventName,
} from '@seti/shared'
import { currentRequestSource } from '../access.js'
import { analyticsEvents } from '../store/analytics.js'
import { KEEP_ROWS } from './keep.js'

/** Events held in memory between writes; past this the oldest are dropped. */
const BUFFER_MAX = 2000
const FLUSH_MS = 5000
/** Events one actor may record a minute; a busy or looping agent's excess is dropped and counted. */
export const PER_ACTOR_MINUTE = 120
const MINUTE_MS = 60_000

/** The install's random ids while recording is on; null while it is off. */
interface Recording {
  install: string
  user: string
}

let recording: Recording | null = null
let buffer: AnalyticsRecord[] = []
let dropped = 0
let timer: NodeJS.Timeout | null = null
let minute = 0
const perActor = new Map<AnalyticsActor, number>()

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

/** Counts the event against its actor's minute; false once the actor passed its cap. */
function withinRate(actor: AnalyticsActor): boolean {
  const now = Math.floor(Date.now() / MINUTE_MS)
  if (now !== minute) {
    minute = now
    perActor.clear()
  }
  const count = (perActor.get(actor) ?? 0) + 1
  perActor.set(actor, count)
  return count <= PER_ACTOR_MINUTE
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

interface TrackOptions {
  /** The actor of work no request started; `system` unless named. */
  outside?: AnalyticsActor
  /** How long ago a client saw the event, so its time is the server's clock less that. */
  agoMs?: number
}

/** Whether events are recorded now. */
export const isRecording = () => recording !== null

/** Buffers one event if it fits the catalogue and its actor's cap; true when it was kept. */
function record(event: AnalyticsEventName, props: unknown, options: TrackOptions): boolean {
  if (recording === null) {
    return false
  }
  const parsed = ANALYTICS_EVENTS[event].safeParse(props)
  const actor = actorNow(options.outside ?? 'system')
  if (!parsed.success || !withinRate(actor)) {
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
    timestamp: new Date(Date.now() - (options.agoMs ?? 0)).toISOString(),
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
  options: Pick<TrackOptions, 'outside'> = {},
): void {
  record(event, props, options)
}

/** Records one event a client reported, checked against the catalogue like the server's own. */
export const trackFromClient = (event: BrowserEventName, props: unknown, agoMs: number): boolean =>
  record(event, props, { agoMs })
