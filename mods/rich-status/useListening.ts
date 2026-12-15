import type { ModPolled, UiModApi } from '@seti/mod-api'
import { useSyncExternalStore } from 'react'
import type { Listening } from './listening.js'

/** How often a view asks Seti; Seti reads Spotify only as often as its last answer allows. */
const POLL_MS = 25_000

export type ListeningSource = ModPolled<{ listening: Listening | null }>

/** What plays, and when this browser got that answer, so the bar moves on by its own clock. */
export interface Heard {
  listening: Listening
  heardAt: number
}

/** The one poll of what plays, shared by the card, its rail mark, the panel and Today. */
export const listeningSource = (api: Pick<UiModApi, 'poll'>): ListeningSource => api.poll('/listening', POLL_MS)

const OFF = { data: undefined, error: null }
const idle = () => () => undefined
const offSnapshot = () => OFF

/** When this browser first got each answer; a poll that changed nothing keeps the same answer. */
const firstHeard = new WeakMap<object, number>()

function firstHeardAt(answer: object): number {
  const known = firstHeard.get(answer)
  if (known !== undefined) {
    return known
  }
  const at = Date.now()
  firstHeard.set(answer, at)
  return at
}

/**
 * What plays now while the Spotify switch is on; with it off, nothing polls. A hidden tab never
 * asks, since Seti's polls wait while the page is hidden.
 */
export function useListening(poll: ListeningSource, settings: Record<string, unknown> | null): Heard | null {
  const on = settings?.spotify === true
  const { data } = useSyncExternalStore(on ? poll.subscribe : idle, on ? poll.getSnapshot : offSnapshot)
  const listening = on ? (data?.listening ?? null) : null
  return listening === null || data === undefined ? null : { listening, heardAt: firstHeardAt(data) }
}

/** How far in it is at `now`: moving on while it plays, never past its end. */
export function progressAt({ listening, heardAt }: Heard, now: number): number {
  const moved = listening.playing ? Math.max(0, now - heardAt) : 0
  const at = listening.progress_ms + moved
  return listening.duration_ms > 0 ? Math.min(listening.duration_ms, at) : at
}
