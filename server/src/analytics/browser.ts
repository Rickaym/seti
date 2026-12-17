import type { BrowserEventsInput, BrowserEventsResult } from '@seti/shared'
import { refuseDelegates } from '../ea-guard.js'
import { isRecording, trackFromClient } from './track.js'

/**
 * Records the events the user's own client reported; `trackFromClient` takes only browser events,
 * each checked against the catalogue, and counts every one it drops (ANL-10).
 */
export function recordBrowserEvents(input: BrowserEventsInput): BrowserEventsResult {
  refuseDelegates('report usage events')
  let recorded = 0
  for (const { event, props, ms_ago } of input.events) {
    if (trackFromClient(event, props, ms_ago)) {
      recorded += 1
    }
  }
  return { recording: isRecording(), recorded, dropped: input.events.length - recorded }
}

/** Whether the client should report events at all; it sends nothing while this is false. */
export function browserRecording(): { recording: boolean } {
  refuseDelegates('see usage analytics')
  return { recording: isRecording() }
}
