import type { ArchivedTaskEntry, TaskListEntry } from '@seti/shared'
import { ArrowLeft, Check, ChevronDown } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Hint } from '@/components/Hint'
import { CHORDS, useChords } from '@/components/shortcuts/chords'
import { useCalmLayout } from '@/components/theme/layout'
import { Button } from '@/components/ui/button'
import { useNarrow } from '@/hooks/useMedia'
import { useArchivedTasks, useTasks } from '@/hooks/useTasks'
import { onRevealNeedsYou, storeCollapsed, storedCollapsed } from '@/lib/needs-you'
import { navigate } from '@/lib/route'
import { openStartPage } from '@/lib/start-context'
import { cn } from '@/lib/utils'
import { useOpenFromNeedsYou } from '@/panels/requests/useRequestsPane'
import { AgentFilter } from '@/panels/tasks/AgentFilter'
import { AgentListRow } from '@/panels/tasks/AgentListRow'
import { AgentsHeader } from '@/panels/tasks/AgentsHeader'
import { ArchivedRows } from '@/panels/tasks/ArchivedRows'
import { ListFailure } from '@/panels/tasks/ListFailure'
import { listedGroups, type AgentRow } from '@/panels/tasks/agent-list'
import { useActiveLayout } from '@/panels/tasks/agents-layouts'
import { CalmAgentGroups } from '@/panels/tasks/calm/CalmAgentGroups'
import { ImportSessionsDialog } from '@/panels/tasks/import/ImportSessionsDialog'
import { useLiveSubtasks, type LiveSubtasks } from '@/panels/tasks/live-subtasks'
import { useAgentRows } from '@/panels/tasks/useAgentRows'
import { WorkspaceSwitcher } from '@/panels/tasks/workspaces/WorkspaceSwitcher'
import { useShownWorkspace } from '@/panels/tasks/workspaces/useShownWorkspace'
import { useWorkspaceRow } from '@/shell/calm/sidebar-state'

const showAgent = (taskId: string) => {
  navigate('agents', taskId)
}

/** What the list shows now, above its rows, with the way back at its end. */
function ListNote({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border py-1.5 pr-1.5 pl-3">
      <span className="min-w-0 truncate text-xs text-muted-foreground">{text}</span>
      {children}
    </div>
  )
}

function NoMatch({ query }: { query: string }) {
  return <p className="p-4 text-sm text-muted-foreground">No agents match &quot;{query.trim()}&quot;.</p>
}

function StartLink({ label }: { label: string }) {
  return (
    <button
      type="button"
      className="text-primary hover:underline"
      onClick={() => {
        openStartPage()
      }}
    >
      {label}
    </button>
  )
}

const GROUP_HEADER =
  'sticky top-0 z-10 flex w-full items-center gap-1.5 border-b border-border bg-background px-3 py-1 text-2xs font-semibold text-muted-foreground'

/** Agents whose turn failed or ended with a question, above the rest; it folds away. */
function NeedsYouGroup({ count, children }: { count: number; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(storedCollapsed)
  const id = useId()
  const header = useRef<HTMLButtonElement>(null)
  const toggle = () => {
    setCollapsed(!collapsed)
    storeCollapsed(!collapsed)
  }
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
    <section aria-label="Needs you">
      <button
        ref={header}
        type="button"
        aria-expanded={!collapsed}
        aria-controls={id}
        className={cn(
          GROUP_HEADER,
          'text-destructive outline-none hover:bg-accent focus-visible:bg-accent pointer-coarse:min-h-11',
        )}
        onClick={toggle}
      >
        <ChevronDown className={cn('size-3 shrink-0 transition-transform', collapsed && '-rotate-90')} aria-hidden />
        <span>Needs you</span>
        <span className="ml-auto tabular-nums" aria-label={`${String(count)} agents`}>
          {count}
        </span>
      </button>
      <div id={id} hidden={collapsed}>
        {children}
      </div>
    </section>
  )
}

/** Active agents under a filter: those that need the user first, then the rest. */
function ActiveList({
  tasks,
  live,
  selectedId,
  draggable,
  filter,
  archiving,
}: {
  tasks: readonly TaskListEntry[]
  live: LiveSubtasks | null
  selectedId: string | null
  draggable: boolean
  /** The filter shows only once opened from the header; `focusTick` focuses it again. */
  filter: { open: boolean; onClose: () => void; focusTick: number }
  /** Archive shows on every row until `onDone`. */
  archiving: { on: boolean; onDone: () => void }
}) {
  const [query, setQuery] = useState('')
  if (!filter.open && query !== '') {
    setQuery('')
  }
  const [calm] = useCalmLayout()
  const rows = useAgentRows(tasks, live, selectedId)
  const { needsYou, others } = useMemo(() => listedGroups(rows, query), [rows, query])
  const fromNeedsYou = useOpenFromNeedsYou()
  const item = (place: 'list' | 'needsYou') => (row: AgentRow) => (
    <AgentListRow
      key={row.task.id}
      row={row}
      selected={row.task.id === selectedId}
      draggable={draggable}
      place={place}
      archiving={archiving.on}
      onOpen={place === 'needsYou' ? fromNeedsYou : showAgent}
    />
  )
  if (tasks.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        No agents yet. <StartLink label="Start one" />
      </p>
    )
  }
  return (
    <>
      {filter.open && (
        <AgentFilter query={query} onQuery={setQuery} focusTick={filter.focusTick} onClose={filter.onClose} />
      )}
      {archiving.on && (
        <ListNote text="Archive agents">
          <Hint text="Hide Archive on the rows again">
            <Button size="xs" variant="ghost" onClick={archiving.onDone}>
              <Check />
              Done
            </Button>
          </Hint>
        </ListNote>
      )}
      {calm ? (
        <CalmAgentGroups
          needsYou={needsYou}
          others={others}
          selectedId={selectedId}
          draggable={draggable}
          archiving={archiving.on}
        >
          {needsYou.length + others.length === 0 && <NoMatch query={query} />}
        </CalmAgentGroups>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {needsYou.length + others.length === 0 && <NoMatch query={query} />}
          {needsYou.length > 0 && (
            <NeedsYouGroup count={needsYou.length}>{needsYou.map(item('needsYou'))}</NeedsYouGroup>
          )}
          {others.length > 0 && (
            <section aria-label={needsYou.length > 0 ? 'Other agents' : 'Agents'}>
              {needsYou.length > 0 && <h2 className={GROUP_HEADER}>Other agents</h2>}
              {others.map(item('list'))}
            </section>
          )}
        </div>
      )}
    </>
  )
}

/** The archived agents of the shown workspace, read-only, with the way back to the active ones. */
function ArchivedList({
  tasks,
  loaded,
  selectedId,
  onBack,
}: {
  tasks: readonly ArchivedTaskEntry[]
  loaded: boolean
  selectedId: string | null
  onBack: () => void
}) {
  return (
    <>
      <ListNote text="Archived, read-only">
        <Hint text="Back to active agents">
          <Button size="xs" variant="ghost" onClick={onBack}>
            <ArrowLeft />
            Active
          </Button>
        </Hint>
      </ListNote>
      <ArchivedRows archived={tasks} selectedId={selectedId} loaded={loaded} />
    </>
  )
}

/** The workspace switcher atop the Calm sidebar, or above the list everywhere else. */
function SwitcherPlace({ inSidebar, children }: { inSidebar: boolean; children: ReactNode }) {
  const slot = useWorkspaceRow()
  if (!inSidebar) {
    return <>{children}</>
  }
  return <>{slot !== null && createPortal(children, slot)}</>
}

/** The agent list with its header, filter, archived view and import, beside the agent. */
export function AgentList({ selectedId }: { selectedId: string | null }) {
  const { tasks, loaded, error, refresh } = useTasks()
  const narrow = useNarrow()
  const layout = useActiveLayout(narrow)
  const { archived, loaded: archivedLoaded } = useArchivedTasks()
  const [showArchived, setShowArchived] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [searching, setSearching] = useState(false)
  const [focusTick, setFocusTick] = useState(0)
  const live = useLiveSubtasks()
  const [calm] = useCalmLayout()
  const closeSearch = useCallback(() => {
    setSearching(false)
  }, [])
  useChords([
    {
      chord: CHORDS.filterAgents,
      run: () => {
        setShowArchived(false)
        setSearching(true)
        setFocusTick((tick) => tick + 1)
      },
    },
    {
      chord: CHORDS.importSessions,
      run: () => {
        setImporting(true)
      },
    },
  ])
  const selected = tasks.find((t) => t.id === selectedId)
  const view = useShownWorkspace(selected ?? archived.find((t) => t.id === selectedId), tasks, archived)
  const listed = view.shownId !== null
  return (
    <>
      <AgentsHeader
        narrow={narrow}
        inSidebar={calm && !narrow}
        searching={showArchived ? null : searching}
        onSearching={setSearching}
        archived={showArchived}
        onArchived={setShowArchived}
        archiving={!showArchived && archiving}
        onArchiving={(on) => {
          setShowArchived(false)
          setArchiving(on)
        }}
        onImport={() => {
          setImporting(true)
        }}
      />
      <SwitcherPlace inSidebar={calm && !narrow}>
        <WorkspaceSwitcher workspaces={view.workspaces} current={view.shown} />
      </SwitcherPlace>
      <ListFailure error={error} loaded={loaded} />
      {showArchived ? (
        <ArchivedList
          tasks={view.archived}
          loaded={archivedLoaded && listed}
          selectedId={selectedId}
          onBack={() => {
            setShowArchived(false)
          }}
        />
      ) : (
        listed && (
          <ActiveList
            tasks={view.tasks}
            live={live}
            selectedId={selectedId}
            draggable={layout?.acceptsAgents === true}
            filter={{ open: searching, onClose: closeSearch, focusTick }}
            archiving={{
              on: archiving,
              onDone: () => {
                setArchiving(false)
              },
            }}
          />
        )
      )}
      {importing && (
        <ImportSessionsDialog
          onClose={() => {
            setImporting(false)
          }}
          onDone={(taskId) => {
            setImporting(false)
            refresh()
            navigate('agents', taskId)
          }}
        />
      )}
    </>
  )
}
