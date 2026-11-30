import { useEffect, useRef } from 'react'
import { noticeDismissals } from '@/lib/request-notices'

/** Records the request card as seen once half of it is in view, so no notification repeats it. */
export function useSeenCard<T extends Element>(key: string) {
  const ref = useRef<T>(null)
  useEffect(() => {
    const el = ref.current
    if (el === null || typeof IntersectionObserver === 'undefined') {
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          noticeDismissals.dismiss([key])
          observer.disconnect()
        }
      },
      { threshold: 0.5 },
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [key])
  return ref
}
