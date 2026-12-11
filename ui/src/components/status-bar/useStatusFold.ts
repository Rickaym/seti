import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { foldKeys, type FoldItem } from './fold'

/** The narrowest the daylight band gets on wide screens before status items start to fold. */
const BAND_MIN = 200

/** The share of the phone strip the status items may take; the sky keeps the rest. */
const PHONE_SHARE = 0.5

interface Measured {
  items: FoldItem[]
  /** The width of every item the bar shows now. */
  shown: number
}

const sameKeys = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((key) => b.has(key))

/** Each item that draws something, with its width now or, while folded, as it was last seen. */
function measure(wrappers: readonly HTMLElement[], widths: Map<string, number>): Measured {
  const items: FoldItem[] = []
  let shown = 0
  for (const wrapper of wrappers) {
    const key = wrapper.dataset.foldKey ?? ''
    if (wrapper.childElementCount === 0) {
      continue
    }
    if (wrapper.hidden === false) {
      const width = wrapper.getBoundingClientRect().width
      widths.set(key, width)
      shown += width
    }
    const width = widths.get(key) ?? 0
    if (width > 0) {
      items.push({ key, width })
    }
  }
  return { items, shown }
}

/** How wide the status items may grow: their box plus what the band can still give up. */
function capacity(root: HTMLElement, phone: boolean): number {
  const header = root.closest('header')
  if (phone) {
    return (header?.clientWidth ?? 0) * PHONE_SHARE
  }
  const band = header?.querySelector('[data-slot="sky-band"]')
  const slack = band ? Math.max(0, band.getBoundingClientRect().width - BAND_MIN) : 0
  return root.clientWidth + slack
}

/**
 * Which status items fold into the Status list so the rest fit on one row. The bar marks each
 * item's box with `data-fold-key`; the root clips, so a frame before a fold never overlaps.
 */
export function useStatusFold(
  root: RefObject<HTMLElement | null>,
  phone: boolean,
  pinned: ReadonlySet<string>,
): { folded: ReadonlySet<string>; count: number } {
  const [state, setState] = useState<{ folded: ReadonlySet<string>; count: number }>({ folded: new Set(), count: 0 })
  const widths = useRef(new Map<string, number>())
  const pinnedKey = [...pinned].join(' ')

  useLayoutEffect(() => {
    const node = root.current
    if (node === null) {
      return undefined
    }
    const pins = new Set(pinnedKey === '' ? [] : pinnedKey.split(' '))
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
      const { items, shown } = measure(wrappers, widths.current)
      const room = capacity(node, phone) - (node.scrollWidth - shown) - 1
      const folded = foldKeys(items, room, pins)
      const count = items.filter((item) => folded.has(item.key)).length
      setState((prev) => (prev.count === count && sameKeys(prev.folded, folded) ? prev : { folded, count }))
    }
    const changes = new MutationObserver(update)
    changes.observe(node, { childList: true, subtree: true, characterData: true })
    resize.observe(node)
    const header = node.closest('header')
    if (header !== null) {
      resize.observe(header)
    }
    update()
    return () => {
      resize.disconnect()
      changes.disconnect()
    }
  }, [root, phone, pinnedKey])

  return state
}
