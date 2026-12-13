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
  /** The highest y the stack's top may reach, such as the top of the main area. */
  top: number
  /** The stack's own size, with nothing cut off. */
  width: number
  height: number
  obstacles: readonly Edges[]
}

/** Where the stack's bottom edge sits and the most height it may take there before it scrolls. */
export interface StackPlace {
  edge: number
  room: number
}

/** The room above a bottom edge, or null when an obstacle or its gap covers that edge. */
function roomAbove(edge: number, top: number, column: readonly Edges[]): number | null {
  let ceiling = top
  for (const box of column) {
    if (box.top >= edge + STACK_GAP) {
      continue
    }
    if (box.bottom > edge - STACK_GAP) {
      return null
    }
    ceiling = Math.max(ceiling, box.bottom + STACK_GAP)
  }
  return edge - ceiling
}

/**
 * The stack's place: the gap above the corner, or the gap above the lowest obstacle in its
 * column that leaves room for all of it. When no place holds all of it, the one with the most
 * room, where it scrolls; it never reaches past `top`. Obstacles outside its column do not move
 * it.
 */
export function stackPlace({ corner, top, width, height, obstacles }: Placement): StackPlace {
  const right = corner.x - STACK_RIGHT
  const left = right - width
  const column = obstacles.filter((box) => box.left < right && box.right > left)
  const edges = [corner.y - STACK_GAP, ...column.map((box) => box.top - STACK_GAP)]
    .filter((edge) => edge <= corner.y - STACK_GAP)
    .sort((a, b) => b - a)
  let best: StackPlace = { edge: corner.y - STACK_GAP, room: 0 }
  for (const edge of edges) {
    const room = roomAbove(edge, top, column)
    if (room === null) {
      continue
    }
    if (room >= height) {
      return { edge, room }
    }
    if (room > best.room) {
      best = { edge, room }
    }
  }
  return best
}
