import { ErrorBoundary } from '@/components/ErrorBoundary'
import { DetailPane, ListPane } from '@/components/SplitPane'
import { useCalmLayout } from '@/components/theme/layout'
import { useNarrow } from '@/hooks/useMedia'
import { useArchivedTasks, useTasks } from '@/hooks/useTasks'
import { PANES } from '@/lib/pane-size'
import { TERMINAL_ROUTE } from '@/lib/route'
import { AgentList } from '@/panels/tasks/AgentList'
import { AgentView } from '@/panels/tasks/AgentView'
import { ArchivedTaskDetail } from '@/panels/tasks/ArchivedTaskDetail'
import { StartPage } from '@/panels/tasks/StartPage'
import { DetailSkeleton } from '@/panels/tasks/TranscriptSkeleton'
import { useActiveLayout, useLayoutPlace } from '@/panels/tasks/agents-layouts'
import { reportSubtasks } from '@/panels/tasks/live-subtasks'
import { useHandoff } from '@/panels/tasks/start/handoff'
import { useShownWorkspace } from '@/panels/tasks/workspaces/useShownWorkspace'
import { TerminalOr } from '@/panels/terminal/TerminalAlone'
import { TerminalsPage } from '@/panels/terminal/TerminalsPage'
import { useAgentsInSidebar } from '@/shell/calm/sidebar-state'

/** The start page's id in `#agents/new`; agent ids are UUIDs, so it never names one. */
const NEW = 'new'

/**
 * `terminalId` is the terminal the address names, shown alone or focused in a layout. The agent
 * list sits beside the agent, or in the Calm sidebar while that holds it.
 */
export function TasksPanel(props: { selectedId: string | null; subId: string | null; terminalId: string | null }) {
  const { selectedId, subId, terminalId } = props
  const { tasks, loaded, refresh } = useTasks()
  const narrow = useNarrow()
  const layout = useActiveLayout(narrow)
  const { archived } = useArchivedTasks()
  const listInSidebar = useAgentsInSidebar()
  const [calm] = useCalmLayout()

  const selected = tasks.find((t) => t.id === selectedId)
  const selectedArchived = selected === undefined ? archived.find((t) => t.id === selectedId) : undefined
  const view = useShownWorkspace(selected ?? selectedArchived, tasks, archived)
  const listed = view.shownId !== null
  const place = useLayoutPlace(layout, { selectedId, terminalId, listed: selected !== undefined, loaded })
  const terminalsPage = calm && selectedId === TERMINAL_ROUTE && terminalId === null
  const handoff = useHandoff()
  const handing = calm && layout === null && handoff !== null && handoff === selectedId

  const detail = () => {
    if (selectedId === NEW || (selectedId === null && layout === null) || handing) {
      return <StartPage routeId={selectedId} />
    }
    if (layout !== null && place.inLayout) {
      const Layout = layout.view
      return (
        <Layout
          tasks={view.tasks}
          loaded={loaded && listed}
          routeId={place.routeId}
          subId={subId}
          terminalId={place.terminalId}
          onChanged={refresh}
          onSubtasks={reportSubtasks}
        />
      )
    }
    if (selected) {
      return <AgentView task={selected} subId={subId} onChanged={refresh} onSubtasks={reportSubtasks} />
    }
    if (selectedArchived) {
      return <ArchivedTaskDetail key={selectedArchived.id} task={selectedArchived} />
    }
    return <DetailSkeleton />
  }

  return (
    <div className="flex h-full min-h-0">
      {!listInSidebar && (
        <ListPane
          detailOpen={selectedId !== null}
          pane={PANES.agents}
          label="Resize agent list"
          className={place.listHidden ? 'md:hidden' : ''}
        >
          <AgentList selectedId={selectedId} />
        </ListPane>
      )}
      <DetailPane detailOpen={selectedId !== null}>
        <ErrorBoundary name="This agent" resetKey={`${selectedId ?? ''}/${subId ?? ''}`}>
          {terminalsPage ? <TerminalsPage /> : <TerminalOr id={place.alone} detail={detail} />}
        </ErrorBoundary>
      </DetailPane>
    </div>
  )
}
