import { AsyncLocalStorage } from 'node:async_hooks'
import {
  ANALYTICS_EVENTS,
  ANALYTICS_SURFACES,
  type AnalyticsActor,
  type AnalyticsEventName,
  type AnalyticsProps,
  type AnalyticsRecord,
  type AnalyticsSurface,
} from '@seti/shared'
import { currentRequestSource } from '../access.js'
import { analyticsEvents } from '../store/analytics.js'

/** Events held in memory between writes; past this the oldest are dropped. */
const BUFFER_MAX = 2000
const FLUSH_MS = 5000

/** The install's random ids while recording is on; null while it is off. */
interface Recording {
  install: string
  user: string
}

let recording: Recording | null = null
let buffer: AnalyticsRecord[] = []
let dropped = 0
let timer: NodeJS.Timeout | null = null

const surfaces = new AsyncLocalStorage<AnalyticsSurface>()

const surfaceOf = (value: string | undefined): AnalyticsSurface =>
  ANALYTICS_SURFACES.find((surface) => surface === value) ?? 'none'

/** Runs a request with the surface its client named, so events it causes carry it. */
export const withSurface = async (header: string | undefined, next: () => Promise<void>) =>
  surfaces.run(surfaceOf(header), next)

function actorNow(): AnalyticsActor {
  const via = currentRequestSource()?.via
  if (via === undefined) {
    return 'system'
  }
  return via === 'ea' || via === 'agent' || via === 'mod' ? via : 'user'
}

async function flush(): Promise<void> {
  const batch = buffer
  buffer = []
  try {
    await analyticsEvents.insert(batch)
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

/** Events the buffer or a failed write lost since the server started. */
export const droppedAnalytics = () => dropped

/**
 * Records one catalogue event while recording is on. It never throws, waits or fails the action:
 * an event whose properties do not fit the catalogue is dropped and counted (ANL-3, ANL-7).
 */
export function track<N extends AnalyticsEventName>(
  event: N,
  props: AnalyticsProps<N>,
  options: { actor?: AnalyticsActor } = {},
): void {
  if (recording === null) {
    return
  }
  const parsed = ANALYTICS_EVENTS[event].safeParse(props)
  if (!parsed.success) {
    dropped += 1
    return
  }
  if (buffer.length >= BUFFER_MAX) {
    buffer.shift()
    dropped += 1
  }
  buffer.push({
    event,
    distinct_id: recording.user,
    timestamp: new Date().toISOString(),
    properties: {
      ...parsed.data,
      install: recording.install,
      surface: surfaces.getStore() ?? 'none',
      actor: options.actor ?? actorNow(),
    },
  })
  schedule()
}
