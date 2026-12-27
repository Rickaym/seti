import { useLayoutEffect, useRef } from 'react'
import { popValue } from './pop'

/**
 * A ref for the element that shows `value`; a later change of the value pops it once while the
 * element was already showing. Its first draw, an element that appears with the change (as a
 * count does when data loads) and re-renders that keep the value, as polling does, stay still.
 */
export function useValuePop<T extends HTMLElement>(value: unknown) {
  const ref = useRef<T>(null)
  const was = useRef(value)
  const shown = useRef<Element | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    const changed = !Object.is(was.current, value)
    was.current = value
    if (changed && element !== null && shown.current === element) {
      popValue(element)
    }
    shown.current = element
  }, [value])
  return ref
}
