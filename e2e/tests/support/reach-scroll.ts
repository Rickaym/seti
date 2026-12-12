/** Runs in the page: content that a clipping box cuts off where no scroll can bring it into view. */
export function cutOffContent({ controls, exempt }: { controls: string; exempt: string }): string[] {
  type Axis = 'x' | 'y'
  interface Span {
    lo: number
    hi: number
  }
  const SLACK_PX = 4
  const styles = new Map<Element, CSSStyleDeclaration>()
  const style = (el: Element): CSSStyleDeclaration => {
    const known = styles.get(el)
    if (known !== undefined) {
      return known
    }
    const fresh = getComputedStyle(el)
    styles.set(el, fresh)
    return fresh
  }
  const root = document.documentElement
  const describe = (el: Element) => {
    if (el === root) {
      return 'the viewport'
    }
    const role = el.getAttribute('role')
    const label = el.getAttribute('aria-label') ?? el.getAttribute('data-slot') ?? el.getAttribute('data-testid')
    const parts = [el.tagName.toLowerCase(), role === null ? '' : `role=${role}`, label === null ? '' : `"${label}"`]
    const text = el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40)
    return [`<${parts.filter((part) => part !== '').join(' ')}>`, text === '' ? '' : `"${text}"`].join(' ').trim()
  }
  const shown = (el: Element) => {
    const box = el.getBoundingClientRect()
    return (
      box.width > 1 &&
      box.height > 1 &&
      el.closest('[aria-hidden="true"],[inert]') === null &&
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
  }
  const hasText = (el: Element) =>
    Array.from(el.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '')
  const overflowOf = (el: Element, axis: Axis) => (axis === 'y' ? style(el).overflowY : style(el).overflowX)
  const overflows = (el: Element, axis: Axis) =>
    axis === 'y' ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1
  const scrolls = (el: Element, axis: Axis) => ['auto', 'scroll'].includes(overflowOf(el, axis)) && overflows(el, axis)
  /** Ellipses, line clamps, faded edges and screen-reader-only boxes cut text off on purpose. */
  const truncates = (el: Element) => {
    const look = style(el)
    const clamp = look.getPropertyValue('-webkit-line-clamp')
    const collapsed = el.clientWidth <= 1 || el.clientHeight <= 1
    return (
      look.textOverflow === 'ellipsis' || (clamp !== '' && clamp !== 'none') || look.maskImage !== 'none' || collapsed
    )
  }
  const spanOf = (el: Element, axis: Axis): Span => {
    const box = el.getBoundingClientRect()
    return axis === 'y' ? { lo: box.top, hi: box.bottom } : { lo: box.left, hi: box.right }
  }
  const paddingSpan = (el: Element, axis: Axis): Span => {
    const box = el.getBoundingClientRect()
    return axis === 'y'
      ? { lo: box.top + el.clientTop, hi: box.top + el.clientTop + el.clientHeight }
      : { lo: box.left + el.clientLeft, hi: box.left + el.clientLeft + el.clientWidth }
  }
  /** Whether `el` contains a box placed `mode`, so that el's clipping reaches it. */
  const contains = (el: Element, mode: string) => {
    const look = style(el)
    const isolates =
      look.transform !== 'none' ||
      look.filter !== 'none' ||
      look.perspective !== 'none' ||
      /paint|layout|strict|content/.test(look.contain) ||
      look.willChange.includes('transform')
    return mode === 'fixed' ? isolates : isolates || look.position !== 'static'
  }
  const clipsAt = (el: Element, axis: Axis) =>
    overflowOf(el, axis) !== 'visible' && !(el === document.body && overflowOf(root, axis) === 'visible')
  const viewportScrolls = (axis: Axis) => {
    const own = overflowOf(root, axis)
    const overflow = own === 'visible' ? overflowOf(document.body, axis) : own
    return !['hidden', 'clip'].includes(overflow) && overflows(root, axis)
  }
  const outside = (span: Span, box: Span) => span.lo < box.lo - SLACK_PX || span.hi > box.hi + SLACK_PX

  /** The ancestors whose clipping reaches `leaf`, nearest first, and whether it ends up fixed. */
  const clipChain = (leaf: Element): { chain: Element[]; fixed: boolean } => {
    const chain: Element[] = []
    let mode = style(leaf).position
    for (let at = leaf.parentElement; at !== null && at !== root; at = at.parentElement) {
      if ((mode === 'absolute' || mode === 'fixed') && !contains(at, mode)) {
        continue
      }
      mode = style(at).position
      chain.push(at)
    }
    return { chain, fixed: mode === 'fixed' }
  }
  /** The box that cuts `leaf` off along `axis`, or null when a scroll reaches all of it. */
  const cutBy = (leaf: Element, axis: Axis): Element | null => {
    const { chain, fixed } = clipChain(leaf)
    let span = spanOf(leaf, axis)
    for (const at of chain.filter((el) => clipsAt(el, axis))) {
      if (scrolls(at, axis)) {
        span = paddingSpan(at, axis)
      } else if (outside(span, paddingSpan(at, axis))) {
        return truncates(at) ? null : at
      }
    }
    if (!fixed && viewportScrolls(axis)) {
      return null
    }
    const end = axis === 'y' ? root.clientHeight : root.clientWidth
    return outside(span, { lo: 0, hi: end }) ? root : null
  }

  const leaves = Array.from(document.body.querySelectorAll('*')).filter(
    (el) =>
      (el.matches(controls) || hasText(el)) && el.closest(exempt === '' ? ':not(*)' : exempt) === null && shown(el),
  )
  const cuts = new Map<Element, { leaf: Element; axis: Axis; more: number }>()
  for (const leaf of leaves) {
    for (const axis of ['y', 'x'] as const) {
      const by = cutBy(leaf, axis)
      const seen = by === null ? undefined : cuts.get(by)
      if (seen !== undefined) {
        seen.more += 1
      } else if (by !== null) {
        cuts.set(by, { leaf, axis, more: 0 })
      }
      if (by !== null) {
        break
      }
    }
  }
  return Array.from(cuts, ([by, { leaf, axis, more }]) => {
    const others = more === 0 ? '' : ` and ${String(more)} more`
    return `cut off ${axis === 'y' ? 'below or above' : 'beside'} ${describe(by)}: ${describe(leaf)}${others}`
  })
}
