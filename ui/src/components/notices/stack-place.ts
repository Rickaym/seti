/** The space between the stack and what lies under it: the gap between cards (gap-3). */
export const STACK_GAP = 12
/** The stack's distance from the right edge of the main content area (right-4). */
export const STACK_RIGHT = 16
/** What the stack must never cover: composers and live call controls. */
export const STACK_OBSTACLES = '[data-composer], [data-call-controls]'

export interface Edges {
  top: number
  bottom: number
  left: number
  right: number
}

interface Placement {
  /** The bottom right corner the stack hangs from, in viewport coordinates. */
  corner: { x: number; y: number }
  /** The stack's own size. */
  width: number
  height: number
  obstacles: readonly Edges[]
}

/** Whether an obstacle comes within the gap of the stack's box. */
function blocks(box: Edges, stack: Edges): boolean {
  const across = box.left < stack.right && box.right > stack.left
  return across && box.top < stack.bottom + STACK_GAP && box.bottom > stack.top - STACK_GAP
}

/**
 * The y of the stack's bottom edge: the gap above the corner, or the gap above the highest
 * obstacle its column would otherwise touch. Obstacles elsewhere on the page do not move it.
 */
export function stackEdge({ corner, width, height, obstacles }: Placement): number {
  const right = corner.x - STACK_RIGHT
  const left = right - width
  const lowestFirst = [...obstacles].sort((a, b) => b.top - a.top)
  let edge = corner.y - STACK_GAP
  for (let pass = 0; pass <= obstacles.length; pass++) {
    const hit = lowestFirst.find((box) => blocks(box, { left, right, top: edge - height, bottom: edge }))
    if (hit === undefined) {
      return edge
    }
    edge = hit.top - STACK_GAP
  }
  return edge
}
