import type { PullRequest } from '@seti/shared'
import { ChevronDown } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { StatusGlyph } from '@/components/StatusGlyph'
import { onRevealNeedsYou, storeCollapsed, storedCollapsed } from '@/lib/needs-you'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { useOpenFromNeedsYou } from '@/panels/requests/useRequestsPane'
import { byState, type AgentRow } from '@/panels/tasks/agent-list'
import { usePrStatuses } from '@/panels/tasks/usePrStatuses'
import { CalmAgentRow } from './CalmAgentRow'
import { rowPrUrl } from './row-meta'
import { useRowArrows } from './useRowArrows'

const COUNT = 'font-medium text-muted-foreground/80 tabular-nums'

/** A group's sparse label and its count, which says how many agents it holds. */
function GroupLabel({ label, count }: { label: string; count: number }) {
  return (
    <h3 className="flex items-center gap-2 px-2.5 pt-4 pb-1 text-xs font-semibold text-muted-foreground">
      {label}
      <span className={COUNT} aria-label={`${String(count)} ${count === 1 ? 'agent' : 'agents'}`}>
        {count}
      </span>
    </h3>
  )
}

/** One soft raised card at the top of the list, holding only the agents that need the user. */
function NeedsYouTray({ count, children }: { count: number; children: ReactNode }) {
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
    <section
      aria-label="Needs you"
      data-tray=""
      className="mt-1 rounded-xl border border-border bg-popover px-1 pb-1 text-popover-foreground"
    >
      <button
        ref={header}
        type="button"
        aria-expanded={!collapsed}
        aria-controls={id}
        className="focus-ring-inset flex w-full items-center gap-2 rounded-lg px-2.5 pt-2.5 pb-1.5 text-left text-xs font-semibold pointer-coarse:min-h-11"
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
      <div id={id} hidden={collapsed}>
        {children}
      </div>
    </section>
  )
}

const showAgent = (taskId: string) => {
  navigate('agents', taskId)
}

/** The open PRs the resting rows speak for, so one batched lookup serves the whole list. */
function usePrsOf(rows: readonly AgentRow[]): ReadonlyMap<string, PullRequest> {
  const urls = useMemo(
    () =>
      rows.flatMap((row) => {
        const url = rowPrUrl(row.task)
        const state = url === null ? undefined : row.task.pr_states.by_url[url]
        return url === null || state === 'merged' || state === 'closed' ? [] : [url]
      }),
    [rows],
  )
  return usePrStatuses(urls).statuses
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
  const prs = usePrsOf(idle)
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
  const rowOf = (place: 'list' | 'needsYou') => (row: AgentRow) => {
    const url = rowPrUrl(row.task)
    return (
      <CalmAgentRow
        key={row.task.id}
        row={row}
        selected={row.task.id === selectedId}
        draggable={draggable}
        place={place}
        archiving={archiving}
        pr={url === null ? undefined : prs.get(url)}
        onOpen={place === 'needsYou' ? openFromTray : showAgent}
      />
    )
  }
  return (
    <div ref={scroller} data-calm-agents="" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      {children}
      {needsYou.length > 0 && <NeedsYouTray count={needsYou.length}>{needsYou.map(rowOf('needsYou'))}</NeedsYouTray>}
      {running.length > 0 && (
        <section aria-label="Running">
          <GroupLabel label="Running" count={running.length} />
          {running.map(rowOf('list'))}
        </section>
      )}
      {idle.length > 0 && (
        <section aria-label="Idle">
          <GroupLabel label="Idle" count={idle.length} />
          {idle.map(rowOf('list'))}
        </section>
      )}
    </div>
  )
}
