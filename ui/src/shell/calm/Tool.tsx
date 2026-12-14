import { useId, type ComponentType } from 'react'
import { Hint } from '@/components/Hint'
import { NewsDot } from '@/components/NewsDot'
import { ICON_CORNER, SectionCount } from '@/components/SectionCount'
import { describedBy } from '@/lib/described-by'
import { cn } from '@/lib/utils'

/** A row at the sidebar's foot, a column in its rail, labelled tiles on the phone's More. */
export type GridShape = 'row' | 'column' | 'tiles'

interface ToolProps {
  label: string
  icon: ComponentType<{ className?: string }>
  shape: GridShape
  current: boolean
  /** Marks a panel it opens and closes as pressed, rather than the page it leads to as current. */
  toggle?: boolean
  /** A mode that stays on while the user is elsewhere, which its pressed state fills to show. */
  attention?: boolean
  /** The tooltip, such as the label with its shortcut. */
  hint: string
  keys?: string | undefined
  count: { count: number; description: string } | null
  dot?: boolean
  onSelect: () => void
  /** Runs after any tool is picked, as when More closes. */
  onPick?: (() => void) | undefined
}

const CELL: Record<GridShape, string> = {
  row: 'size-8 min-w-0 shrink justify-center rounded-lg pointer-coarse:size-11',
  column: 'size-8 justify-center rounded-lg pointer-coarse:size-11',
  tiles: 'min-h-16 flex-col justify-center gap-1 rounded-xl px-1 text-meta',
}

const ON = 'bg-accent text-accent-foreground'
const ON_ATTENTION = 'bg-attention text-attention-foreground hover:bg-attention/90 hover:text-attention-foreground'

/** A panel's tool says it is pressed while open; a page's says it is the current page. */
const stateAttrs = (current: boolean, toggle: boolean) =>
  toggle ? { 'aria-pressed': current } : { 'aria-current': current ? ('page' as const) : undefined }

interface FaceProps {
  label: string
  icon: ComponentType<{ className?: string }>
  tiles: boolean
  current: boolean
  /** Whether the pressed state fills the tool, which then needs no mark under it. */
  filled: boolean
  count: ToolProps['count']
  countId: string
  newsId: string | null
}

/** The tool's icon with its count and news dot, its name on a tile, and the open page's mark. */
function ToolFace({ label, icon: Icon, tiles, current, filled, count, countId, newsId }: FaceProps) {
  return (
    <>
      <span className="relative">
        <Icon className={tiles ? 'size-[18px]' : 'size-4'} />
        {count !== null && (
          <SectionCount {...count} id={countId} className={cn(ICON_CORNER, 'bg-muted text-foreground')} />
        )}
        {newsId !== null && <NewsDot id={newsId} className="absolute -top-0.5 -right-1" />}
      </span>
      {tiles && <span className={cn(current && 'font-medium')}>{label}</span>}
      {current && !filled && (
        <span
          aria-hidden
          data-current-mark=""
          className="absolute inset-x-2 bottom-0.5 h-0.5 rounded-full bg-foreground pointer-coarse:inset-x-3"
        />
      )}
    </>
  )
}

/** One tool: an icon button with its name, count and the mark of the page it opens. */
export function Tool(props: ToolProps) {
  const { label, icon, shape, current, toggle = false, attention = false, hint, keys, count } = props
  const { dot = false, onSelect, onPick } = props
  const countId = useId()
  const newsId = useId()
  const tiles = shape === 'tiles'
  return (
    <Hint text={tiles ? '' : hint} side={shape === 'column' ? 'right' : 'top'}>
      <button
        type="button"
        aria-label={label}
        {...stateAttrs(current, toggle)}
        aria-keyshortcuts={keys}
        aria-describedby={describedBy(count !== null && countId, dot && newsId)}
        onClick={() => {
          onSelect()
          onPick?.()
        }}
        className={cn(
          'focus-ring relative flex items-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
          CELL[shape],
          current && (attention ? ON_ATTENTION : ON),
        )}
      >
        <ToolFace
          label={label}
          icon={icon}
          tiles={tiles}
          current={current}
          filled={current && attention}
          count={count}
          countId={countId}
          newsId={dot ? newsId : null}
        />
      </button>
    </Hint>
  )
}
