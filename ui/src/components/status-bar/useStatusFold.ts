import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { foldKeys, type FoldItem } from './fold'

interface Fold {
  folded: ReadonlySet<string>
  /** How many folded items draw something now. */
  count: number
}

const NONE: Fold = { folded: new Set(), count: 0 }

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
 * Which status items of one line fold into the Status list so the rest fit its width. The line
 * marks each item's box with `data-fold-key` and what never folds, such as the health mark, with
 * `data-fold-fixed`. A line that is off folds nothing and measures nothing.
 */
export function useStatusFold(line: RefObject<HTMLElement | null>, on: boolean): Fold {
  const [state, setState] = useState<Fold>(NONE)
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
      const fixed = [...node.querySelectorAll('[data-fold-fixed]')].reduce(
        (sum, part) => sum + part.getBoundingClientRect().width,
        0,
      )
      const room = node.clientWidth - fixed - 1
      const folded = foldKeys(items, room)
      const count = items.filter((item) => folded.has(item.key)).length
      setState((prev) => (prev.count === count && sameKeys(prev.folded, folded) ? prev : { folded, count }))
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
