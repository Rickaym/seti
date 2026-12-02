import { useEffect, useRef, type RefObject } from 'react'

/** A ref whose element, or the first field inside it, takes focus once it shows. */
export function useFocusOnShow<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null)
  useEffect(() => {
    const element = ref.current
    const fields = 'input, textarea'
    const field = element?.matches(fields) === true ? element : element?.querySelector<HTMLElement>(fields)
    field?.focus()
  }, [])
  return ref
}
