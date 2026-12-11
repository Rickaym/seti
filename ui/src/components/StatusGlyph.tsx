import { glyphName, type GlyphState } from '@/components/glyph-name'
import { cn } from '@/lib/utils'

/** Rows and lists, the open agent's header, and the small sign beside a count. */
type GlyphSize = 'row' | 'header' | 'count'

/** Colour is spent once: attention marks what needs the user, red only a real failure. */
const TONE: Readonly<Record<GlyphState, string>> = {
  blocked: 'text-attention',
  asking: 'text-attention',
  running: 'text-running',
  idle: 'text-muted-foreground',
  complete: 'text-muted-foreground',
  error: 'text-destructive',
  interrupted: 'text-foreground',
  stopped: 'text-muted-foreground',
  waiting: 'text-muted-foreground',
  archived: 'text-muted-foreground',
}

const SLOT: Readonly<Record<GlyphSize, string>> = { row: 'size-4', header: 'size-4', count: 'size-2.5' }
const SHAPE: Readonly<Record<GlyphSize, string>> = { row: 'size-[9px]', header: 'size-2.5', count: 'size-2' }

const OUTLINE = {
  x: 0.75,
  y: 0.75,
  width: 8.5,
  height: 8.5,
  rx: 2,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
} as const

function FailMark() {
  return (
    <>
      <rect width={10} height={10} rx={2.4} fill="currentColor" />
      <rect x={4.25} y={2} width={1.5} height={4} rx={0.6} className="fill-background" />
      <rect x={4.25} y={7} width={1.5} height={1.5} rx={0.6} className="fill-background" />
    </>
  )
}

/** The softened shape of each state, drawn in a 10 by 10 box. */
function GlyphShape({ state }: { state: GlyphState }) {
  switch (state) {
    case 'blocked':
      return <rect x={1.85} y={1.85} width={6.3} height={6.3} rx={1.5} transform="rotate(45 5 5)" fill="currentColor" />
    case 'asking':
      return (
        <path
          d="M2.2 0H7.8A2.2 2.2 0 0 1 10 2.2V5.3A2.2 2.2 0 0 1 7.8 7.5H5L2.2 10V7.5A2.2 2.2 0 0 1 0 5.3V2.2A2.2 2.2 0 0 1 2.2 0Z"
          fill="currentColor"
        />
      )
    case 'running':
      return <circle cx={5} cy={5} r={4.25} fill="currentColor" />
    case 'idle':
      return <rect {...OUTLINE} />
    case 'complete':
      return <rect width={10} height={10} rx={2.4} fill="currentColor" />
    case 'error':
      return <FailMark />
    case 'interrupted':
      return (
        <>
          <rect {...OUTLINE} />
          <path d="M9.25 3.5V7.25A2 2 0 0 1 7.25 9.25H3.5Z" fill="currentColor" />
        </>
      )
    case 'waiting':
      return (
        <>
          <rect {...OUTLINE} />
          <rect x={3.1} y={3} width={1.3} height={4} rx={0.5} fill="currentColor" />
          <rect x={5.6} y={3} width={1.3} height={4} rx={0.5} fill="currentColor" />
        </>
      )
    case 'stopped':
    case 'archived':
      return (
        <>
          <rect {...OUTLINE} />
          <rect x={3.3} y={3.3} width={3.4} height={3.4} rx={0.8} fill="currentColor" />
        </>
      )
  }
}

interface StatusGlyphProps {
  state: GlyphState
  size?: GlyphSize
  /** The accessible name; null when text beside the glyph already says the state. */
  label?: string | null
  className?: string | undefined
}

/**
 * Seti's mark for a state: the shape carries it, so it never rests on colour alone. Running is a
 * dot in a faint ring that breathes unless the user asked for less motion.
 */
export function StatusGlyph({ state, size = 'row', label, className }: StatusGlyphProps) {
  const name = label === undefined ? glyphName(state) : label
  const ring = state === 'running' && size !== 'count'
  const shape = (
    <svg viewBox="0 0 10 10" aria-hidden className={ring ? 'size-[7px]' : SHAPE[size]}>
      <GlyphShape state={state} />
    </svg>
  )
  return (
    <span
      role={name === null ? undefined : 'img'}
      aria-label={name ?? undefined}
      aria-hidden={name === null ? true : undefined}
      data-glyph={state}
      className={cn('inline-flex shrink-0 items-center justify-center', SLOT[size], TONE[state], className)}
    >
      {ring ? (
        <span className="glyph-ring flex size-3.5 items-center justify-center rounded-full">{shape}</span>
      ) : (
        shape
      )}
    </span>
  )
}
