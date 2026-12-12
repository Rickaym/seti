import type { GlyphState } from '@/components/glyph-name'

/**
 * How a planet draws one state. The body is filled while the agent is at work or waits on the
 * user, hollow while it rests, half filled when its turn was cut off. A ring round it says what
 * the state asks: an orbit while it runs, the attention colour while it waits on the user, the
 * failure colour when its turn failed.
 */
export interface PlanetShape {
  body: 'full' | 'hollow' | 'half'
  ring: 'orbit' | 'attention' | 'failure' | null
  /** A dashed outline: paused, and Seti continues it by itself. */
  dashed: boolean
  /** A small mark in the middle: a dot once finished, a square once stopped or archived. */
  core: 'dot' | 'square' | null
  /** Drawn toward the muted text colour, for an archived agent. */
  faded: boolean
}

const shape = (body: PlanetShape['body'], extra: Partial<PlanetShape> = {}): PlanetShape => ({
  body,
  ring: null,
  dashed: false,
  core: null,
  faded: false,
  ...extra,
})

/** One sign per state, the same in the list, the header, the grid and on Home's map. */
export const PLANET_SHAPES: Readonly<Record<GlyphState, PlanetShape>> = {
  running: shape('full', { ring: 'orbit' }),
  blocked: shape('full', { ring: 'attention' }),
  asking: shape('full', { ring: 'attention' }),
  idle: shape('hollow'),
  complete: shape('hollow', { core: 'dot' }),
  error: shape('hollow', { ring: 'failure' }),
  interrupted: shape('half'),
  waiting: shape('hollow', { dashed: true }),
  stopped: shape('hollow', { core: 'square' }),
  archived: shape('hollow', { core: 'square', faded: true }),
}

/** The planet's geometry in its 16 by 16 box, which the map scales to a node's radius. */
export const PLANET = {
  centre: 8,
  /** A filled body's radius. */
  body: 4.5,
  /** A hollow body's radius to the middle of its outline, so both reach the same edge. */
  hollow: 3.75,
  outline: 1.5,
  ring: 6.75,
  ringWidth: 1.5,
  /** The share of the orbit the moving arc covers. */
  arc: 0.28,
} as const
