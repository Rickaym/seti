import { SquareTerminal } from 'lucide-react'
import { useId, type ComponentType } from 'react'
import { Hint } from '@/components/Hint'
import { NavBottomViews } from '@/components/NavBottomViews'
import { NewsDot } from '@/components/NewsDot'
import { SectionCount } from '@/components/SectionCount'
import { chordAria, chordLabel, sectionChord } from '@/components/shortcuts/chords'
import { describedBy } from '@/lib/described-by'
import { useNewsPages } from '@/lib/mod-views'
import { navigate, TERMINAL_ROUTE, type Route } from '@/lib/route'
import { useSectionBadge, useSectionGroups, type SidebarItem } from '@/lib/sections'
import { cn } from '@/lib/utils'
import { TERMINAL_SHORTCUT, TERMINAL_SHORTCUT_ARIA } from '@/panels/terminal/terminal-shortcut'
import { useTerminalList } from '@/panels/terminal/terminal-store'
import { useOpenTerminal } from '@/panels/terminal/useOpenTerminal'

/** A row at the sidebar's foot, a column in its rail, labelled tiles on the phone's More. */
type GridShape = 'row' | 'column' | 'tiles'

interface ToolProps {
  label: string
  icon: ComponentType<{ className?: string }>
  shape: GridShape
  current: boolean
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
  row: 'size-11 justify-center rounded-lg',
  column: 'size-11 justify-center rounded-lg',
  tiles: 'min-h-16 flex-col justify-center gap-1 rounded-xl px-1 text-xs',
}

/** One tool: an icon button with its name, count and the mark of the page it opens. */
function Tool({ label, icon: Icon, shape, current, hint, keys, count, dot = false, onSelect, onPick }: ToolProps) {
  const countId = useId()
  const newsId = useId()
  const tiles = shape === 'tiles'
  return (
    <Hint text={tiles ? '' : hint} side={shape === 'column' ? 'right' : 'top'}>
      <button
        type="button"
        aria-label={label}
        aria-current={current ? 'page' : undefined}
        aria-keyshortcuts={keys}
        aria-describedby={describedBy(count !== null && countId, dot && newsId)}
        onClick={() => {
          onSelect()
          onPick?.()
        }}
        className={cn(
          'focus-ring relative flex items-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
          CELL[shape],
          current && 'bg-accent text-accent-foreground',
        )}
      >
        <span className="relative">
          <Icon className="size-[18px]" />
          {count !== null && (
            <SectionCount
              {...count}
              id={countId}
              className="-top-1.5 -right-2.5 translate-x-0 bg-muted text-foreground"
            />
          )}
          {dot && <NewsDot id={newsId} className="absolute -top-0.5 -right-1" />}
        </span>
        {tiles && <span className={cn(current && 'font-medium')}>{label}</span>}
        {current && (
          <span
            aria-hidden
            data-current-mark=""
            className="absolute inset-x-3 bottom-0.5 h-0.5 rounded-full bg-foreground"
          />
        )}
      </button>
    </Hint>
  )
}

interface GridProps {
  shape: GridShape
  route: Route
  onPick?: (() => void) | undefined
}

const counted = (count: number) =>
  count === 0 ? null : { count, description: count === 1 ? '1 terminal open' : `${String(count)} terminals open` }

function TerminalsTool({ shape, route, onPick }: GridProps) {
  const open = useOpenTerminal()
  const count = useTerminalList().terminals.length
  return (
    <Tool
      label="Terminals"
      icon={SquareTerminal}
      shape={shape}
      current={route.section === 'agents' && route.id === TERMINAL_ROUTE}
      hint={`Terminals (${TERMINAL_SHORTCUT})`}
      onPick={onPick}
      keys={TERMINAL_SHORTCUT_ARIA}
      count={counted(count)}
      onSelect={() => {
        void open()
      }}
    />
  )
}

function SectionTool({ item, shape, route, dot, onPick }: GridProps & { item: SidebarItem; dot: boolean }) {
  const count = useSectionBadge(item)
  const chord = item.digit === null ? null : sectionChord(item.digit)
  return (
    <Tool
      label={item.label}
      icon={item.icon}
      shape={shape}
      current={route.section === item.key}
      hint={chord === null ? item.label : `${item.label} (${chordLabel(chord)})`}
      keys={chord === null ? undefined : chordAria(chord)}
      count={count}
      dot={dot}
      onPick={onPick}
      onSelect={() => {
        navigate(item.key)
      }}
    />
  )
}

/** The sections the grid holds: Context, the mods' sections, then Settings last. */
function useGridSections(): SidebarItem[] {
  const items = useSectionGroups().flatMap((group) => (group.group === 'Work' ? [] : group.items))
  return [...items.filter((item) => item.key !== 'settings'), ...items.filter((item) => item.key === 'settings')]
}

const GRID: Record<GridShape, string> = {
  row: 'flex items-center justify-between gap-1 px-2 py-2',
  column: 'flex flex-col items-center gap-1 py-2',
  tiles: 'grid grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] gap-1 px-2 py-2',
}

/**
 * Terminals, the mods' views such as Pad, Context, the mods' sections such as Dreams, and
 * Settings, as icon buttons. On the phone the mods' views sit under More instead.
 */
export function ToolGrid({ shape, route, onPick }: GridProps) {
  const news = useNewsPages().length > 0
  return (
    <nav aria-label="Tools" className={GRID[shape]}>
      <TerminalsTool shape={shape} route={route} onPick={onPick} />
      {shape !== 'tiles' && <NavBottomViews layout="rail" bare />}
      {useGridSections().map((item) => (
        <SectionTool
          key={item.key}
          item={item}
          shape={shape}
          route={route}
          dot={news && item.key === 'settings'}
          onPick={onPick}
        />
      ))}
    </nav>
  )
}
