/** Which side of its control a hint prefers; it flips when that side has no room. */
export type HintSide = 'top' | 'right' | 'bottom' | 'left'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

const GAP = 6
const EDGE = 8

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)))

const FLIP: Record<HintSide, HintSide> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }

function fits(
  side: HintSide,
  anchor: Box,
  bubble: { width: number; height: number },
  view: { width: number; height: number },
) {
  switch (side) {
    case 'top':
      return anchor.top - GAP - bubble.height >= EDGE
    case 'bottom':
      return anchor.top + anchor.height + GAP + bubble.height <= view.height - EDGE
    case 'left':
      return anchor.left - GAP - bubble.width >= EDGE
    case 'right':
      return anchor.left + anchor.width + GAP + bubble.width <= view.width - EDGE
  }
}

/** Where a hint's bubble goes beside its control, kept inside the viewport. */
export function placeHint(
  preferred: HintSide,
  anchor: Box,
  bubble: { width: number; height: number },
  view: { width: number; height: number },
): { side: HintSide; left: number; top: number } {
  const side = fits(preferred, anchor, bubble, view) ? preferred : FLIP[preferred]
  const centerX = anchor.left + anchor.width / 2 - bubble.width / 2
  const centerY = anchor.top + anchor.height / 2 - bubble.height / 2
  const across = { left: clamp(centerX, EDGE, view.width - EDGE - bubble.width) }
  const down = { top: clamp(centerY, EDGE, view.height - EDGE - bubble.height) }
  switch (side) {
    case 'top':
      return { side, ...across, top: anchor.top - GAP - bubble.height }
    case 'bottom':
      return { side, ...across, top: anchor.top + anchor.height + GAP }
    case 'left':
      return { side, ...down, left: anchor.left - GAP - bubble.width }
    case 'right':
      return { side, ...down, left: anchor.left + anchor.width + GAP }
  }
}
