import { BROWSER_EVENTS, type BrowserEventName, type BrowserEventsInput, type BrowserEventsResult } from '@seti/shared'
import { refuseDelegates } from '../ea-guard.js'
import { isRecording, trackFromClient } from './track.js'

const isBrowserEvent = (event: string): event is BrowserEventName =>
  (BROWSER_EVENTS as readonly string[]).includes(event)

/**
 * Records the events the user's own client reported. Only browser events are taken, each checked
 * against the catalogue; a server event's name from a client is dropped like a bad one (ANL-10).
 */
export function recordBrowserEvents(input: BrowserEventsInput): BrowserEventsResult {
  refuseDelegates('report usage events')
  let recorded = 0
  for (const { event, props, ms_ago } of input.events) {
    if (isBrowserEvent(event) && trackFromClient(event, props, ms_ago)) {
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
