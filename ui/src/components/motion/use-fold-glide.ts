import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { glideFold, still } from './fold'

interface FoldGlideOptions {
  /** Closes at once instead, as when the reader's place would move too far to glide. */
  instantClose?: () => boolean
  /** Closed, the element has no height at all, as a folded card's body. */
  foldsAway?: boolean
  /** Runs each time the element reaches its full height, by a glide or at once; keep it stable. */
  onOpened?: () => void
}

/**
 * Glides an element between its closed height, such as a text cut to two lines, and its full
 * height when the reader toggles it. Heights are read once per toggle; an open that comes from
 * elsewhere, such as find, stays instant. Returns the toggle, which also reverses a glide under
 * way; `show`, which opens at once and cancels a closing glide, for find and links; and whether
 * the element reads as open: closed from the moment a closing glide starts.
 */
export function useFoldGlide(
  element: RefObject<HTMLElement | null>,
  open: boolean,
  setOpen: (open: boolean) => void,
  { instantClose = () => false, foldsAway = false, onOpened = still }: FoldGlideOptions = {},
) {
  const heading = useRef<boolean | null>(null)
  const pending = useRef<number | null>(null)
  const cut = useRef(0)
  const stop = useRef(still)
  const [closing, setClosing] = useState(false)
  if (closing && !open) {
    setClosing(false)
  }
  useLayoutEffect(() => {
    const el = element.current
    const from = pending.current
    pending.current = null
    heading.current = null
    stop.current()
    stop.current = still
    if (!open || el === null) {
      return
    }
    if (from === null) {
      onOpened()
      return
    }
    heading.current = true
    stop.current = glideFold(el, { from, to: el.offsetHeight }, () => {
      heading.current = null
      onOpened()
    })
  }, [element, open, onOpened])
  const toggle = () => {
    const el = element.current
    const next = !(heading.current ?? open)
    const from = el?.offsetHeight ?? 0
    stop.current()
    stop.current = still
    heading.current = next
    setClosing(false)
    if (el === null) {
      setOpen(next)
    } else if (next && open) {
      stop.current = glideFold(el, { from, to: el.offsetHeight }, () => {
        heading.current = null
        onOpened()
      })
    } else if (next) {
      cut.current = from
      pending.current = from
      setOpen(true)
    } else if ((cut.current < 1 && !foldsAway) || instantClose()) {
      setOpen(false)
    } else {
      el.scrollTo({ top: 0 })
      setClosing(true)
      stop.current = glideFold(el, { from, to: cut.current, keep: true }, () => {
        setOpen(false)
      })
    }
  }
  const show = useCallback(() => {
    stop.current()
    stop.current = still
    heading.current = null
    setClosing(false)
    setOpen(true)
  }, [setOpen])
  return { toggle, show, expanded: open && !closing }
}
