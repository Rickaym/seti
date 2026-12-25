import { useEffect, useState } from 'react'
import { prefersReducedMotion, UNFOLD_MS } from '@/lib/motion'

/**
 * Whether a part that unmounts when closed should still be in the page: it stays for the fold's
 * time after `open` turns false, so a sheet can slide away; reduced motion lets it go at once.
 */
export function useLingering(open: boolean): boolean {
  const [kept, setKept] = useState(open)
  if (open && !kept) {
    setKept(true)
  }
  useEffect(() => {
    if (open || !kept) {
      return undefined
    }
    const timer = window.setTimeout(
      () => {
        setKept(false)
      },
      prefersReducedMotion() ? 0 : UNFOLD_MS,
    )
    return () => {
      window.clearTimeout(timer)
    }
  }, [open, kept])
  return open || kept
}
