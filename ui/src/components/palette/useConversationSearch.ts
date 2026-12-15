import {
  normalizeSearchQuery,
  SEARCH_QUERY_MIN,
  type ConversationHit,
  type ConversationSearchResult,
  type MeaningOff,
  type RelatedMode,
} from '@seti/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiGet, errorText, RequestError } from '@/api'
import { relatedShown } from './conversation-values'

/** Exact hits come soon after typing stops; related ones, after a pause. */
const EXACT_DEBOUNCE_MS = 200
const RELATED_PAUSE_MS = 800
/** The palette never renders more hits than this, however far the user pages. */
const SHOWN_MAX = 120

export interface ConversationSearch {
  /** The normalized query, or '' while it is too short to run. */
  query: string
  hits: readonly ConversationHit[]
  related: readonly ConversationHit[]
  relatedMode: RelatedMode
  /** Why related hits matched by words, once they came back. */
  relatedOff: MeaningOff | null
  /** More exact hits exist past the shown ones. */
  hasMore: boolean
  searching: boolean
  loadingMore: boolean
  timedOut: boolean
  error: string | null
  more: () => void
}

interface Found {
  key: string
  hits: readonly ConversationHit[]
  next: string | null
  timedOut: boolean
  error: string | null
}

/** The EA index's related messages for a query, which a separate, later call asks for. */
interface RelatedFound {
  key: string
  hits: readonly ConversationHit[]
  mode: RelatedMode
  off: MeaningOff | null
}

const searchUrl = (q: string, extra: Record<string, string> = {}) =>
  `/search?${new URLSearchParams({ q, ...extra }).toString()}`

const fromResult = (key: string, result: ConversationSearchResult): Found => ({
  key,
  hits: result.hits,
  next: result.next,
  timedOut: result.timed_out,
  error: null,
})

const EMPTY: Omit<Found, 'key'> = { hits: [], next: null, timedOut: false, error: null }

/** Seti answers 429 when newer searches took this one's turn; the next keystroke asks again. */
const TOO_MANY = 429
const skipped = (e: unknown) => e instanceof RequestError && e.status === TOO_MANY

interface Setters {
  setFound: (found: Found) => void
  setRelated: (related: RelatedFound) => void
}

/** Asks for exact hits after the debounce and related ones after the pause; returns the stop. */
function startSearch(key: string, { setFound, setRelated }: Setters): () => void {
  const controller = new AbortController()
  const exact = setTimeout(() => {
    apiGet<ConversationSearchResult>(searchUrl(key), controller.signal)
      .then((result) => {
        setFound(fromResult(key, result))
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setFound({ ...EMPTY, key, error: errorText(e) })
        }
      })
  }, EXACT_DEBOUNCE_MS)
  const related = setTimeout(() => {
    apiGet<ConversationSearchResult>(searchUrl(key, { related: 'true' }), controller.signal)
      .then((result) => {
        setRelated({ key, hits: result.related, mode: result.related_mode, off: result.related_off })
      })
      .catch(() => undefined)
  }, RELATED_PAUSE_MS)
  return () => {
    clearTimeout(exact)
    clearTimeout(related)
    controller.abort()
  }
}

type View = Omit<ConversationSearch, 'loadingMore' | 'more'>

function viewOf(key: string | null, shown: Found | null, related: RelatedFound | null): View {
  const { hits, next, timedOut, error } = shown ?? { ...EMPTY, key: '' }
  const extra = related !== null && related.key === key ? related : null
  return {
    query: key ?? '',
    hits,
    related: shown === null || extra === null ? [] : relatedShown(hits, extra.hits),
    relatedMode: extra?.mode ?? 'off',
    relatedOff: extra?.off ?? null,
    hasMore: next !== null && hits.length < SHOWN_MAX,
    searching: key !== null && shown === null,
    timedOut,
    error,
  }
}

/** Search across every agent's conversation as the user types, dropping answers to older queries. */
export function useConversationSearch(term: string): ConversationSearch {
  const q = normalizeSearchQuery(term)
  const key = q.length >= SEARCH_QUERY_MIN ? q : null
  const [found, setFound] = useState<Found | null>(null)
  const [related, setRelated] = useState<RelatedFound | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const paging = useRef<AbortController | null>(null)
  const shown = found !== null && found.key === key ? found : null

  useEffect(() => {
    if (key === null) {
      return
    }
    const stop = startSearch(key, { setFound, setRelated })
    return () => {
      stop()
      paging.current?.abort()
    }
  }, [key])

  const more = useCallback(() => {
    const next = shown?.next ?? null
    if (shown === null || next === null || paging.current !== null || shown.hits.length >= SHOWN_MAX) {
      return
    }
    const controller = new AbortController()
    paging.current = controller
    setLoadingMore(true)
    apiGet<ConversationSearchResult>(searchUrl(shown.key, { cursor: next }), controller.signal)
      .then((result) => {
        setFound((prev) =>
          prev?.key === shown.key ? { ...prev, hits: [...prev.hits, ...result.hits], next: result.next } : prev,
        )
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted && !skipped(e)) {
          setFound((prev) => (prev?.key === shown.key ? { ...prev, error: errorText(e) } : prev))
        }
      })
      .finally(() => {
        paging.current = null
        setLoadingMore(false)
      })
  }, [shown])

  return { ...viewOf(key, shown, related), loadingMore, more }
}
