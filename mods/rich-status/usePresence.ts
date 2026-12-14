import type { ModPolled, UiModApi } from '@seti/mod-api'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { dayAround } from './format.js'
import type { Presence } from './presence.js'

const POLL_MS = 60_000

type PresencePoll = ModPolled<Presence>

/** The poll of each day's presence, shared by the card, its rail mark, the panel and Today. */
export type PresenceSource = (now: number) => PresencePoll

export function presenceSource(api: Pick<UiModApi, 'poll'>): PresenceSource {
  const polls = new Map<string, PresencePoll>()
  return (now) => {
    const { from, to } = dayAround(now)
    const path = `/presence?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    const known = polls.get(path)
    if (known !== undefined) {
      return known
    }
    const poll = api.poll<Presence>(path, POLL_MS)
    polls.set(path, poll)
    return poll
  }
}

interface Ticker {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => number
}

/** One clock per interval, ticking only while a view reads it, offline too. */
function ticker(everyMs: number): Ticker {
  let now = Date.now()
  let timer: ReturnType<typeof setInterval> | undefined
  const listeners = new Set<() => void>()
  const tick = () => {
    now = Date.now()
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      if (timer === undefined) {
        timer = setInterval(tick, everyMs)
        tick()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          clearInterval(timer)
          timer = undefined
        }
      }
    },
    getSnapshot: () => now,
  }
}

const tickers = new Map<number, Ticker>()

/**
 * The time now, moved on every `everyMs` by the browser's own timer, so an event still drops at
 * its end while Seti cannot be reached.
 */
export function useNow(everyMs: number): number {
  const known = tickers.get(everyMs)
  const clock = known ?? ticker(everyMs)
  if (known === undefined) {
    tickers.set(everyMs, clock)
  }
  return useSyncExternalStore(clock.subscribe, clock.getSnapshot)
}

/**
 * Today's presence as last polled, read again as soon as the mod's settings change, such as a
 * source turned on; and the poll, to read it again after a change of its own.
 */
export function usePresence(source: PresenceSource, now: number, settings: Record<string, unknown> | null) {
  const poll = source(now)
  const { data, error } = useSyncExternalStore(poll.subscribe, poll.getSnapshot)
  const seen = useRef<string | null>(null)
  const key = JSON.stringify(settings)
  useEffect(() => {
    if (seen.current !== null && seen.current !== key) {
      poll.refresh()
    }
    seen.current = key
  }, [poll, key])
  return { presence: data, error, poll }
}
