import { useEffect, useRef } from 'react'
import { mayLeave } from '@/lib/leave-guard'
import { navigate, type Route } from '@/lib/route'

/** Where Back leads from a takeover: the page open before its area, or Home. */
export function useBackTarget(route: Route): () => void {
  const memory = useRef({ section: route.section, hash: window.location.hash, before: '' })
  useEffect(() => {
    const seen = memory.current
    if (seen.section !== route.section) {
      seen.before = seen.hash
    }
    seen.section = route.section
    seen.hash = window.location.hash
  }, [route])
  return () => {
    const { before, section } = memory.current
    if (before === '' || before.replace(/^#\/?/, '').split('/')[0] === section) {
      navigate('home')
      return
    }
    void mayLeave().then((ok) => {
      if (ok) {
        window.location.hash = before
      }
    })
  }
}
