import { ChevronDown } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { StatusGlyph } from '@/components/StatusGlyph'
import { useNarrow } from '@/hooks/useMedia'
import { onRevealNeedsYou, storeCollapsed, storedCollapsed } from '@/lib/needs-you'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { useOpenFromNeedsYou } from '@/panels/requests/useRequestsPane'
import { HeadingActions } from '@/panels/tasks/ListActions'
import { byState, type AgentRow } from '@/panels/tasks/agent-list'
import { CalmAgentRow } from './CalmAgentRow'
import { useRowArrows } from './useRowArrows'

const COUNT = 'font-medium text-muted-foreground/80 tabular-nums'

/** Every group heading's text, Needs you included; its diamond alone sets it apart. */
const HEADING = 'flex min-w-0 flex-1 items-center gap-2 text-meta font-semibold text-muted-foreground'

/** A group's sparse label and its count, which says how many agents it holds. */
function GroupLabel({ label, count }: { label: string; count: number }) {
  return (
    <HeadingActions className="pt-5 pr-1 pb-1.5 pl-2.5">
      <h3 className={HEADING}>
        {label}
        <span className={COUNT} aria-label={`${String(count)} ${count === 1 ? 'agent' : 'agents'}`}>
          {count}
        </span>
      </h3>
    </HeadingActions>
  )
}

/** A group's rows, a little apart so each name and reason reads on its own. */
const ROWS = 'space-y-0.5'

/** A raised card in the sidebar; on a phone a band across the screen, set apart by hairlines. */
const TRAY = {
  card: 'mt-2 rounded-xl border border-border bg-popover px-1 pb-1.5 text-popover-foreground',
  band: '-mx-2 mt-2 border-y border-border bg-popover px-2 pb-1.5 text-popover-foreground',
}

function NeedsYouTray({ count, children }: { count: number; children: ReactNode }) {
  const band = useNarrow()
  const [collapsed, setCollapsed] = useState(storedCollapsed)
  const id = useId()
  const header = useRef<HTMLButtonElement>(null)
  useEffect(
    () =>
      onRevealNeedsYou(() => {
        setCollapsed(false)
        storeCollapsed(false)
        header.current?.scrollIntoView({ block: 'start' })
        header.current?.focus({ preventScroll: true })
      }),
    [],
  )
  return (
    <section aria-label="Needs you" data-tray={band ? 'band' : 'card'} className={band ? TRAY.band : TRAY.card}>
      <HeadingActions className="pr-1">
        <button
          ref={header}
          type="button"
          aria-expanded={!collapsed}
          aria-controls={id}
          className={cn(HEADING, 'focus-ring-inset rounded-lg px-2.5 pt-3 pb-2 text-left pointer-coarse:min-h-11')}
          onClick={() => {
            setCollapsed(!collapsed)
            storeCollapsed(!collapsed)
          }}
        >
          <StatusGlyph state="blocked" size="count" label={null} />
          <span>Needs you</span>
          <span className={COUNT} aria-label={`${String(count)} agents`}>
            {count}
          </span>
          <ChevronDown
            className={cn('ml-auto size-3.5 text-muted-foreground transition-transform', collapsed && '-rotate-90')}
            aria-hidden
          />
        </button>
      </HeadingActions>
      <div id={id} hidden={collapsed} className={ROWS}>
        {children}
      </div>
    </section>
  )
}

const showAgent = (taskId: string) => {
  navigate('agents', taskId)
}

interface CalmAgentGroupsProps {
  needsYou: readonly AgentRow[]
  others: readonly AgentRow[]
  selectedId: string | null
  draggable: boolean
  archiving: boolean
  /** Shown above the groups, such as the note that nothing matches the filter. */
  children?: ReactNode
}

/** The Calm agent list: the Needs you tray, then Running and Idle as plain groups. */
export function CalmAgentGroups({
  needsYou,
  others,
  selectedId,
  draggable,
  archiving,
  children,
}: CalmAgentGroupsProps) {
  const { running, idle } = useMemo(() => byState(others), [others])
  const scroller = useRef<HTMLDivElement>(null)
  useRowArrows(scroller)
  const fromNeedsYou = useOpenFromNeedsYou()
  const latest = useRef(fromNeedsYou)
  useLayoutEffect(() => {
    latest.current = fromNeedsYou
  })
  const openFromTray = useCallback((taskId: string) => {
    latest.current(taskId)
  }, [])
  const rowOf = (place: 'list' | 'needsYou') => (row: AgentRow) => (
    <CalmAgentRow
      key={row.task.id}
      row={row}
      selected={row.task.id === selectedId}
      draggable={draggable}
      place={place}
      archiving={archiving}
      onOpen={place === 'needsYou' ? openFromTray : showAgent}
    />
  )
  return (
    <div ref={scroller} data-calm-agents="" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      {children}
      {needsYou.length > 0 && <NeedsYouTray count={needsYou.length}>{needsYou.map(rowOf('needsYou'))}</NeedsYouTray>}
      {running.length > 0 && (
        <section aria-label="Running">
          <GroupLabel label="Running" count={running.length} />
          <div className={ROWS}>{running.map(rowOf('list'))}</div>
        </section>
      )}
      {idle.length > 0 && (
        <section aria-label="Idle">
          <GroupLabel label="Idle" count={idle.length} />
          <div className={ROWS}>{idle.map(rowOf('list'))}</div>
        </section>
      )}
    </div>
  )
}
