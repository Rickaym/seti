import type { ModPolled, UiModApi } from '@seti/mod-api'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Listening } from './listening.js'

/** How often a view asks Seti; Seti reads Spotify only as often as its last answer allows. */
const POLL_MS = 25_000
/** How long after Seti's next read is due a view asks, so the read has run by then. */
const ASK_AFTER_MS = 300

/** What the listening route answers: what plays, and while it plays, when Seti reads next. */
export interface ListeningAnswer {
  listening: Listening | null
  next_in_ms?: number | null
}

/** The one poll of what plays, and the covers the cover route serves. */
export type ListeningSource = ModPolled<ListeningAnswer> & {
  cover: (id: string) => Promise<string | null>
}

/** What plays, when this browser got that answer, and its cover as an image source once loaded. */
export interface Heard {
  listening: Listening
  heardAt: number
  cover: string | null
}

const IMAGE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/

/** Covers asked for, by id; the last few only, shared by every view. */
const covers = new Map<string, Promise<string | null>>()
const COVERS_KEPT = 4

/** The cover an id names, asked once however many views show it. */
async function coverFrom(api: Pick<UiModApi, 'request'>, id: string): Promise<string | null> {
  const known = covers.get(id)
  if (known !== undefined) {
    return known
  }
  const asked = api.request<{ cover: unknown }>('GET', `/cover?id=${encodeURIComponent(id)}`).then(
    ({ cover }) => (typeof cover === 'string' && IMAGE.test(cover) ? cover : null),
    () => null,
  )
  covers.set(id, asked)
  for (const old of [...covers.keys()].slice(0, Math.max(0, covers.size - COVERS_KEPT))) {
    covers.delete(old)
  }
  return asked
}

/** The one poll of what plays, shared by the card, its rail mark, the panel and Today. */
export const listeningSource = (api: Pick<UiModApi, 'poll' | 'request'>): ListeningSource => ({
  ...api.poll<ListeningAnswer>('/listening', POLL_MS),
  cover: async (id) => coverFrom(api, id),
})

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

/** Answers whose next read this browser already asked for, so several views ask once. */
const followed = new WeakSet<object>()

/**
 * Asks again just after Seti's next read is due, such as when a track ends, instead of waiting
 * for the next poll; only on a visible page, and never once no view shows what plays.
 */
function useFollow(poll: ListeningSource, answer: ListeningAnswer | undefined) {
  useEffect(() => {
    const due = answer?.next_in_ms
    if (answer === undefined || typeof due !== 'number' || due >= POLL_MS) {
      return undefined
    }
    const wait = Math.max(0, firstHeardAt(answer) + due - Date.now()) + ASK_AFTER_MS
    const timer = setTimeout(() => {
      if (!followed.has(answer) && document.visibilityState === 'visible') {
        followed.add(answer)
        poll.refresh()
      }
    }, wait)
    return () => {
      clearTimeout(timer)
    }
  }, [poll, answer])
}

/** The cover of what plays as an image source, once loaded; null while loading or with none. */
function useCover(poll: ListeningSource, id: string | null): string | null {
  const [loaded, setLoaded] = useState<{ id: string; src: string | null } | null>(null)
  useEffect(() => {
    if (id === null) {
      return undefined
    }
    let live = true
    void poll.cover(id).then((src) => {
      if (live) {
        setLoaded({ id, src })
      }
    })
    return () => {
      live = false
    }
  }, [poll, id])
  return id !== null && loaded?.id === id ? loaded.src : null
}

/**
 * What plays now while the Spotify switch is on; with it off, nothing polls. A hidden tab never
 * asks, since Seti's polls wait while the page is hidden.
 */
export function useListening(poll: ListeningSource, settings: Record<string, unknown> | null): Heard | null {
  const on = settings?.spotify === true
  const { data } = useSyncExternalStore(on ? poll.subscribe : idle, on ? poll.getSnapshot : offSnapshot)
  const listening = on ? (data?.listening ?? null) : null
  useFollow(poll, on ? data : undefined)
  const cover = useCover(poll, listening?.cover ?? null)
  return listening === null || data === undefined ? null : { listening, heardAt: firstHeardAt(data), cover }
}

/** How far in it is at `now`: moving on while it plays, never past its end. */
export function progressAt({ listening, heardAt }: Pick<Heard, 'listening' | 'heardAt'>, now: number): number {
  const moved = listening.playing ? Math.max(0, now - heardAt) : 0
  const at = listening.progress_ms + moved
  return listening.duration_ms > 0 ? Math.min(listening.duration_ms, at) : at
}
