import type { ArchivedTaskEntry, TaskListEntry } from '@seti/shared'
import { ArrowLeft, Check } from 'lucide-react'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Hint } from '@/components/Hint'
import { CHORDS, useChords } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import { useNarrow } from '@/hooks/useMedia'
import { useArchivedTasks, useTasks } from '@/hooks/useTasks'
import { navigate } from '@/lib/route'
import { openStartPage } from '@/lib/start-context'
import { AgentFilter } from '@/panels/tasks/AgentFilter'
import { AgentsHeader } from '@/panels/tasks/AgentsHeader'
import { ArchivedRows } from '@/panels/tasks/ArchivedRows'
import { ListFailure } from '@/panels/tasks/ListFailure'
import { listedGroups, type AgentRow } from '@/panels/tasks/agent-list'
import { useActiveLayout } from '@/panels/tasks/agents-layouts'
import { CalmAgentGroups, type ListFolders } from '@/panels/tasks/calm/CalmAgentGroups'
import { anyFolder, folderTree } from '@/panels/tasks/folder-tree'
import { ImportSessionsDialog } from '@/panels/tasks/import/ImportSessionsDialog'
import { useLiveSubtasks, type LiveSubtasks } from '@/panels/tasks/live-subtasks'
import { useAgentRows } from '@/panels/tasks/useAgentRows'
import { WorkspaceSwitcher } from '@/panels/tasks/workspaces/WorkspaceSwitcher'
import { useShownWorkspace } from '@/panels/tasks/workspaces/useShownWorkspace'
import { useWorkspaceRow } from '@/shell/calm/sidebar-state'
import { setListView, useListView } from './list-view'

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

/** The folders below Needs you, unless no agent has one or a filter lists matches flat. */
function listFolders(
  rows: readonly AgentRow[],
  groups: { needsYou: readonly AgentRow[]; others: readonly AgentRow[] },
  query: string,
  place: { workspaceId: string; narrow: boolean },
): ListFolders | null {
  if (query.trim() !== '' || !anyFolder(rows)) {
    return null
  }
  const tree = folderTree(groups.others, groups.needsYou)
  return { tree, rows, workspaceId: place.workspaceId, droppable: !place.narrow }
}

/** Active agents under a filter: those that need the user first, then the rest. */
function ActiveList({
  tasks,
  live,
  selectedId,
  workspaceId,
  draggable,
  filter,
  archiving,
}: {
  tasks: readonly TaskListEntry[]
  live: LiveSubtasks | null
  selectedId: string | null
  workspaceId: string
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
  const rows = useAgentRows(tasks, live, selectedId)
  const narrow = useNarrow()
  const { needsYou, others } = useMemo(() => listedGroups(rows, query), [rows, query])
  const folders = useMemo(
    () => listFolders(rows, { needsYou, others }, query, { workspaceId, narrow }),
    [rows, needsYou, others, query, workspaceId, narrow],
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
      <CalmAgentGroups
        needsYou={needsYou}
        others={others}
        selectedId={selectedId}
        draggable={draggable}
        archiving={archiving.on}
        folders={folders}
      >
        {needsYou.length + others.length === 0 && <NoMatch query={query} />}
      </CalmAgentGroups>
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

/** The workspace switcher atop the sidebar; a phone has it in the list's title. */
function SwitcherPlace({ children }: { children: ReactNode }) {
  const slot = useWorkspaceRow()
  return <>{slot !== null && createPortal(children, slot)}</>
}

/** The agent list with its header, filter, archived view and import, beside the agent. */
export function AgentList({ selectedId }: { selectedId: string | null }) {
  const { tasks, loaded, error, refresh } = useTasks()
  const narrow = useNarrow()
  const layout = useActiveLayout(narrow)
  const { archived, loaded: archivedLoaded } = useArchivedTasks()
  const { archived: showArchived, archiving, importing } = useListView()
  const [searching, setSearching] = useState(false)
  const [focusTick, setFocusTick] = useState(0)
  const live = useLiveSubtasks()
  const inSidebar = !narrow
  const closeSearch = useCallback(() => {
    setSearching(false)
  }, [])
  useChords([
    {
      chord: CHORDS.filterAgents,
      run: () => {
        setListView({ archived: false })
        setSearching(true)
        setFocusTick((tick) => tick + 1)
      },
    },
    {
      chord: CHORDS.importSessions,
      run: () => {
        setListView({ importing: true })
      },
    },
  ])
  const selected = tasks.find((t) => t.id === selectedId)
  const view = useShownWorkspace(selected ?? archived.find((t) => t.id === selectedId), tasks, archived)
  const listed = view.shownId !== null
  return (
    <>
      {!inSidebar && (
        <AgentsHeader
          searching={showArchived ? null : searching}
          onSearching={setSearching}
          title={<WorkspaceSwitcher workspaces={view.workspaces} current={view.shown} inTitle />}
        />
      )}
      {inSidebar && (
        <SwitcherPlace>
          <WorkspaceSwitcher workspaces={view.workspaces} current={view.shown} />
        </SwitcherPlace>
      )}
      <ListFailure error={error} loaded={loaded} />
      {showArchived ? (
        <ArchivedList
          tasks={view.archived}
          loaded={archivedLoaded && listed}
          selectedId={selectedId}
          onBack={() => {
            setListView({ archived: false })
          }}
        />
      ) : (
        view.shownId !== null && (
          <ActiveList
            tasks={view.tasks}
            workspaceId={view.shownId}
            live={live}
            selectedId={selectedId}
            draggable={layout?.acceptsAgents === true}
            filter={{ open: searching, onClose: closeSearch, focusTick }}
            archiving={{
              on: archiving,
              onDone: () => {
                setListView({ archiving: false })
              },
            }}
          />
        )
      )}
      {importing && (
        <ImportSessionsDialog
          onClose={() => {
            setListView({ importing: false })
          }}
          onDone={(taskId) => {
            setListView({ importing: false })
            refresh()
            navigate('agents', taskId)
          }}
        />
      )}
    </>
  )
}
