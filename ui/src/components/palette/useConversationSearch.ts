import {
  normalizeSearchQuery,
  SEARCH_QUERY_MIN,
  type ConversationHit,
  type ConversationSearchResult,
  type RelatedMode,
} from '@seti/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiGet, errorText } from '@/api'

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
  related: readonly ConversationHit[]
  relatedMode: RelatedMode
  timedOut: boolean
  error: string | null
}

const searchUrl = (q: string, extra: Record<string, string> = {}) =>
  `/search?${new URLSearchParams({ q, ...extra }).toString()}`

const fromResult = (key: string, result: ConversationSearchResult): Found => ({
  key,
  hits: result.hits,
  next: result.next,
  related: result.related,
  relatedMode: result.related_mode,
  timedOut: result.timed_out,
  error: null,
})

const EMPTY: Omit<Found, 'key'> = {
  hits: [],
  next: null,
  related: [],
  relatedMode: 'off',
  timedOut: false,
  error: null,
}

/** Related hits that already came for this query, kept when the exact ones arrive after them. */
const relatedOf = (prev: Found | null, key: string): Partial<Found> =>
  prev?.key === key ? { related: prev.related, relatedMode: prev.relatedMode } : {}

type SetFound = (update: (prev: Found | null) => Found | null) => void

/** Asks for exact hits after the debounce and related ones after the pause; returns the stop. */
function startSearch(key: string, setFound: SetFound): () => void {
  const controller = new AbortController()
  const failed = (e: unknown) => {
    if (!controller.signal.aborted) {
      setFound((prev) => (prev?.key === key ? prev : { ...EMPTY, key, error: errorText(e) }))
    }
  }
  const exact = setTimeout(() => {
    apiGet<ConversationSearchResult>(searchUrl(key), controller.signal)
      .then((result) => {
        setFound((prev) => ({ ...fromResult(key, result), ...relatedOf(prev, key) }))
      })
      .catch(failed)
  }, EXACT_DEBOUNCE_MS)
  const related = setTimeout(() => {
    apiGet<ConversationSearchResult>(searchUrl(key, { related: 'true' }), controller.signal)
      .then((result) => {
        setFound((prev) =>
          prev?.key === key
            ? { ...prev, related: result.related, relatedMode: result.related_mode }
            : fromResult(key, result),
        )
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

function viewOf(key: string | null, shown: Found | null): View {
  const { hits, next, related, relatedMode, timedOut, error } = shown ?? { ...EMPTY, key: '' }
  return {
    query: key ?? '',
    hits,
    related,
    relatedMode,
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
  const [loadingMore, setLoadingMore] = useState(false)
  const paging = useRef<AbortController | null>(null)
  const shown = found !== null && found.key === key ? found : null

  useEffect(() => {
    if (key === null) {
      return
    }
    const stop = startSearch(key, setFound)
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
        if (!controller.signal.aborted) {
          setFound((prev) => (prev?.key === shown.key ? { ...prev, error: errorText(e) } : prev))
        }
      })
      .finally(() => {
        paging.current = null
        setLoadingMore(false)
      })
  }, [shown])

  return { ...viewOf(key, shown), loadingMore, more }
}
