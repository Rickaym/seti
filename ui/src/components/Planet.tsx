import type { AgentColor } from '@seti/shared'
import { glyphName, type GlyphState } from '@/components/glyph-name'
import { PLANET, PLANET_SHAPES, type PlanetShape } from '@/components/planet-shape'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { cn } from '@/lib/utils'

/** Rows and lists, or the open agent's header beside its name. */
type PlanetSize = 'row' | 'header'

const SLOT: Readonly<Record<PlanetSize, string>> = { row: 'size-4', header: 'size-5' }

const { centre: C, body: BODY, hollow: HOLLOW, outline: OUTLINE, ring: RING, ringWidth: RING_WIDTH } = PLANET
const ARC = Math.round(PLANET.arc * 100)

function Ring({ ring }: { ring: PlanetShape['ring'] }) {
  const circle = { cx: C, cy: C, r: RING, fill: 'none', strokeWidth: RING_WIDTH } as const
  switch (ring) {
    case 'orbit':
      return (
        <>
          <circle {...circle} stroke="currentColor" className="planet-track" />
          <g className="planet-orbit">
            <circle
              {...circle}
              stroke="currentColor"
              pathLength={100}
              strokeDasharray={`${String(ARC)} ${String(100 - ARC)}`}
              strokeLinecap="round"
            />
          </g>
        </>
      )
    case 'attention':
      return <circle {...circle} className="stroke-attention" />
    case 'failure':
      return <circle {...circle} className="stroke-destructive" />
    case null:
      return null
  }
}

function Body({ shape }: { shape: PlanetShape }) {
  if (shape.body === 'full') {
    return <circle cx={C} cy={C} r={BODY} fill="currentColor" />
  }
  return (
    <>
      <circle
        cx={C}
        cy={C}
        r={HOLLOW}
        stroke="currentColor"
        strokeWidth={OUTLINE}
        className="planet-tint"
        {...(shape.dashed ? { pathLength: 12, strokeDasharray: '1.3 0.7' } : {})}
      />
      {shape.body === 'half' && (
        <path
          d={`M${String(C)} ${String(C - HOLLOW)}A${String(HOLLOW)} ${String(HOLLOW)} 0 0 0 ${String(C)} ${String(C + HOLLOW)}Z`}
          fill="currentColor"
        />
      )}
      {shape.core === 'dot' && <circle cx={C} cy={C} r={1.4} fill="currentColor" />}
      {shape.core === 'square' && <rect x={6.6} y={6.6} width={2.8} height={2.8} rx={0.6} fill="currentColor" />}
    </>
  )
}

interface PlanetProps {
  state: GlyphState
  /** The agent's colour; an agent without one gets the muted text colour. */
  color: AgentColor | null
  size?: PlanetSize
  /** The accessible name; null when a wrapper or text beside it already says the state. */
  label?: string | null
  className?: string | undefined
}

/**
 * An agent's one mark: a circle in its colour that is also its state, the same wherever the agent
 * is named and on Home's map. Its orbit turns while the agent runs, and stands still for readers
 * who asked for less motion.
 */
export function Planet({ state, color, size = 'row', label, className }: PlanetProps) {
  const name = label === undefined ? glyphName(state) : label
  return (
    <span
      role={name === null ? undefined : 'img'}
      aria-label={name ?? undefined}
      aria-hidden={name === null ? true : undefined}
      data-planet={state}
      {...agentColorAttr(color)}
      className={cn('planet inline-flex shrink-0', SLOT[size], className)}
    >
      <svg viewBox="0 0 16 16" aria-hidden className="size-full overflow-visible">
        <Ring ring={PLANET_SHAPES[state].ring} />
        <Body shape={PLANET_SHAPES[state]} />
      </svg>
    </span>
  )
}
