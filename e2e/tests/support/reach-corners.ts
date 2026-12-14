/** Never chips: table and grid cells, tabs, media showing its own pixels, and drawn surfaces. */
const NOT_CHIPS = [
  'td',
  'th',
  'svg',
  'img',
  'video',
  'canvas',
  '[role="cell"]',
  '[role="gridcell"]',
  '[role="columnheader"]',
  '[role="rowheader"]',
  '[role="tab"]',
  '.xterm',
  '.cm-editor',
  '.excalidraw',
].join(',')

/** What the corner probe measures: how tall a chip may be, and the elements it skips. */
export interface CornerProbe {
  maxHeight: number
  notChips: string
  exempt: string
}

/**
 * Runs in the page: each small filled chip, badge, dot or tile with four square corners. A chip
 * is shorter than `maxHeight`, narrower than half its parent and paints its own fill or a border
 * on every side; a rotated square is an arrow tip, and a child of a rounded clipping box takes
 * that box's corners.
 */
export function squareChips({ maxHeight, notChips, exempt }: CornerProbe): string[] {
  const px = (value: string) => {
    const n = Number.parseFloat(value)
    return Number.isNaN(n) ? 0 : n
  }
  const visible = (colour: string) => {
    const found = /(?:\/\s*|rgba\([^)]*,\s*)(?<alpha>[\d.]+)(?<unit>%?)\s*\)$/.exec(colour)?.groups
    const alpha = px(found?.alpha ?? '1') / (found?.unit === '%' ? 100 : 1)
    return colour !== 'transparent' && alpha > 0.02
  }
  const behind = (el: Element): string => {
    for (let at = el.parentElement; at !== null; at = at.parentElement) {
      const fill = getComputedStyle(at).backgroundColor
      if (visible(fill)) {
        return fill
      }
    }
    return ''
  }
  const square = (look: CSSStyleDeclaration) =>
    [look.borderTopLeftRadius, look.borderTopRightRadius, look.borderBottomRightRadius, look.borderBottomLeftRadius]
      .map(px)
      .every((radius) => radius === 0)
  const framed = (look: CSSStyleDeclaration) =>
    (['top', 'right', 'bottom', 'left'] as const).every(
      (side) =>
        px(look.getPropertyValue(`border-${side}-width`)) > 0 && visible(look.getPropertyValue(`border-${side}-color`)),
    )
  const turned = (look: CSSStyleDeclaration) => {
    const turn = new DOMMatrixReadOnly(look.transform === 'none' ? undefined : look.transform)
    return turn.b !== 0 || turn.c !== 0
  }
  const shapedByParent = (el: Element) => {
    const parent = el.parentElement
    if (parent === null) {
      return false
    }
    const look = getComputedStyle(parent)
    return (look.overflowX !== 'visible' || look.overflowY !== 'visible') && !square(look)
  }
  const describe = (el: Element) => {
    const slot = el.getAttribute('data-slot') ?? el.getAttribute('aria-label') ?? el.getAttribute('data-testid')
    const text = el.textContent.trim().replace(/\s+/g, ' ').slice(0, 30)
    const box = el.getBoundingClientRect()
    const size = `${String(Math.round(box.width))}x${String(Math.round(box.height))}`
    const name = [el.tagName.toLowerCase(), slot === null ? '' : `"${slot}"`].filter((part) => part !== '').join(' ')
    const quoted = text === '' ? '' : ` "${text}"`
    return `square corners ${size}: <${name}>${quoted}`
  }
  /** Small, narrower than half its parent, and not a cell, a tab or an allowed square. */
  const chipSized = (el: Element) => {
    const box = el.getBoundingClientRect()
    const parent = el.parentElement?.getBoundingClientRect()
    const small = box.height >= 4 && box.height < maxHeight && box.width > 4
    return small && parent !== undefined && box.width < parent.width / 2 && el.closest(notChips) === null
  }
  const paintsSquare = (el: Element) => {
    const look = getComputedStyle(el)
    const fill = visible(look.backgroundColor) && look.backgroundColor !== behind(el)
    return (fill || framed(look)) && square(look) && !turned(look) && !shapedByParent(el)
  }
  return Array.from(document.body.querySelectorAll('*'))
    .filter((el) => chipSized(el) && (exempt === '' || el.closest(exempt) === null))
    .filter((el) => paintsSquare(el) && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    .map(describe)
}

/** Chips are under 40px tall; the reach check adds its allow-list as `exempt`. */
export const CORNER_PROBE = { maxHeight: 40, notChips: NOT_CHIPS }
