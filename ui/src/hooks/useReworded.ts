import { useEffect, useState } from 'react'

/** How long a card's answer buttons ignore taps after Seti words the card again. */
const REWORD_SETTLE_MS = 500

/** How long a card worded again says so. */
const REWORD_SHOWN_MS = 4000

interface Reworded {
  /** The card's words changed while it was shown; it says Updated for a few seconds. */
  updated: boolean
  /** The change is under half a second old, so a tap on an answer button does nothing. */
  settling: boolean
}

/** What a card does with its words' changes: says so, and holds back an answer meant for the old. */
interface RewordGuard extends Reworded {
  /** Runs an answer unless the words just changed; then the tap does nothing and it gives false. */
  guard: <T>(act: () => Promise<T>) => Promise<T | false>
  /** The card's `data-settling` while a tap would do nothing. */
  marker: 'true' | undefined
}

/**
 * Whether a shown card was worded again: `key` is what a tap could act on, such as its answer
 * words and its message, null while they are not loaded, and a change of it marks the card
 * Updated and holds its answers back briefly, so a tap meant for the old words never answers the
 * new ones.
 */
export function useReworded(key: string | null): RewordGuard {
  const [seen, setSeen] = useState(key)
  const [state, setState] = useState<Reworded>({ updated: false, settling: false })
  if (seen !== key) {
    setSeen(key)
    if (seen !== null && key !== null) {
      setState({ updated: true, settling: true })
    }
  }
  useEffect(() => {
    if (!state.settling) {
      return
    }
    const timer = window.setTimeout(() => {
      setState((now) => ({ ...now, settling: false }))
    }, REWORD_SETTLE_MS)
    return () => {
      window.clearTimeout(timer)
    }
  }, [state.settling, seen])
  useEffect(() => {
    if (!state.updated) {
      return
    }
    const timer = window.setTimeout(() => {
      setState({ updated: false, settling: false })
    }, REWORD_SHOWN_MS)
    return () => {
      window.clearTimeout(timer)
    }
  }, [state.updated, seen])
  const guard = async <T>(act: () => Promise<T>): Promise<T | false> => (state.settling ? false : act())
  return { ...state, guard, marker: state.settling ? 'true' : undefined }
}
