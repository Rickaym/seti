/** The nearest area above an element that scrolls; null when only the page does. */
function scrollingAncestor(element: HTMLElement): HTMLElement | null {
  for (let at = element.parentElement; at !== null; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at)
    if (at.scrollHeight - at.clientHeight > 1 && (overflowY === 'auto' || overflowY === 'scroll')) {
      return at
    }
  }
  return null
}

/**
 * Scrolls up until the end of the card that holds `top` is in view, as far as `top` itself stays
 * in view, so the answer buttons under a text that just opened stay in reach.
 */
export function keepCardEndInReach(top: HTMLElement): void {
  const card = top.closest<HTMLElement>('section[aria-label], [role="region"]')
  if (card === null) {
    return
  }
  const scroller = scrollingAncestor(card)
  const view = scroller?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight }
  const by = Math.min(card.getBoundingClientRect().bottom - view.bottom, top.getBoundingClientRect().top - view.top)
  if (by <= 0) {
    return
  }
  if (scroller === null) {
    scrollBy({ top: by })
  } else {
    scroller.scrollBy({ top: by })
  }
}
