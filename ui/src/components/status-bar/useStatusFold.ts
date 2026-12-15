import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { foldKeys, type FoldItem } from './fold'

const NONE: ReadonlySet<string> = new Set()

const sameKeys = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((key) => b.has(key))

/** Each item that draws something, with its width now or, while folded, as it was last seen. */
function measure(wrappers: readonly HTMLElement[], widths: Map<string, number>): FoldItem[] {
  const items: FoldItem[] = []
  for (const wrapper of wrappers) {
    const key = wrapper.dataset.foldKey ?? ''
    if (wrapper.firstElementChild === null) {
      continue
    }
    if (wrapper.hidden === false) {
      widths.set(key, wrapper.getBoundingClientRect().width)
    }
    const width = widths.get(key) ?? 0
    if (width > 0) {
      items.push({ key, width })
    }
  }
  return items
}

/**
 * The keys of one line's status items that fold into the Status list so the rest fit its width.
 * The line marks each item's box with `data-fold-key`. A line that is off folds nothing.
 */
export function useStatusFold(line: RefObject<HTMLElement | null>, on: boolean): ReadonlySet<string> {
  const [state, setState] = useState<ReadonlySet<string>>(NONE)
  const widths = useRef(new Map<string, number>())

  useLayoutEffect(() => {
    const node = line.current
    if (node === null || !on) {
      return undefined
    }
    const resize = new ResizeObserver(() => {
      update()
    })
    function update() {
      if (node === null) {
        return
      }
      const wrappers = [...node.querySelectorAll<HTMLElement>('[data-fold-key]')]
      for (const wrapper of wrappers) {
        resize.observe(wrapper)
      }
      const items = measure(wrappers, widths.current)
      const folded = foldKeys(items, node.clientWidth - 1)
      setState((prev) => (sameKeys(prev, folded) ? prev : folded))
    }
    const changes = new MutationObserver(update)
    changes.observe(node, { childList: true, subtree: true, characterData: true })
    resize.observe(node)
    update()
    return () => {
      resize.disconnect()
      changes.disconnect()
    }
  }, [line, on])

  return on ? state : NONE
}
