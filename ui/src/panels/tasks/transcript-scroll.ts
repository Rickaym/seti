const NEAR_BOTTOM_PX = 80

/** The row at the top of the view and its offset, kept in place when earlier rows load. */
export interface Anchor {
  oldest: number
  id: string | undefined
  offset: number
}

export const isNearBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX

/** Rows that never leave the bottom zone, so no scroll up can ask for earlier ones. */
export const isUnderfilled = (el: HTMLElement) => el.scrollHeight - el.clientHeight <= NEAR_BOTTOM_PX

/** A row, or the group of tool calls it folded into, which keeps the id when earlier calls join. */
const rowNode = (el: HTMLElement, id: string) =>
  el.querySelector<HTMLElement>(`[data-message-id="${id}"], [data-message-rows~="${id}"]`)

/** Orphan results merge into their call once it loads, so they never serve as the anchor. */
export function captureAnchor(el: HTMLElement, oldest: number): Anchor {
  const top = el.getBoundingClientRect().top
  for (const node of el.querySelectorAll<HTMLElement>('[data-message-id]:not([data-orphan]), [data-message-rows]')) {
    const rect = node.getBoundingClientRect()
    if (rect.bottom > top) {
      const id = node.dataset.messageId ?? node.dataset.messageRows?.split(' ').at(-1)
      return { oldest, id, offset: rect.top - top }
    }
  }
  return { oldest, id: undefined, offset: 0 }
}

export function anchorShift(el: HTMLElement, anchor: Anchor): number {
  const node = anchor.id === undefined ? null : rowNode(el, anchor.id)
  return node ? node.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset : 0
}
