import { ErrorBoundary } from '@/components/ErrorBoundary'
import { DetailPane, ListPane } from '@/components/SplitPane'
import { useNarrow } from '@/hooks/useMedia'
import { useArchivedTasks, useTasks } from '@/hooks/useTasks'
import { PANES } from '@/lib/pane-size'
import { AgentList } from '@/panels/tasks/AgentList'
import { AgentView } from '@/panels/tasks/AgentView'
import { ArchivedTaskDetail } from '@/panels/tasks/ArchivedTaskDetail'
import { StartPage } from '@/panels/tasks/StartPage'
import { DetailSkeleton } from '@/panels/tasks/TranscriptSkeleton'
import { useActiveLayout, useLayoutShows } from '@/panels/tasks/agents-layouts'
import { reportSubtasks } from '@/panels/tasks/live-subtasks'
import { useHandoff } from '@/panels/tasks/start/handoff'
import { useShownWorkspace } from '@/panels/tasks/workspaces/useShownWorkspace'
import { useAgentsInSidebar } from '@/shell/calm/sidebar-state'

/** The start page's id in `#agents/new`; agent ids are UUIDs, so it never names one. */
const NEW = 'new'

/** The agent list sits beside the agent, or in the sidebar while that holds it. */
export function TasksPanel(props: { selectedId: string | null; subId: string | null }) {
  const { selectedId, subId } = props
  const { tasks, loaded, refresh } = useTasks()
  const narrow = useNarrow()
  const layout = useActiveLayout(narrow)
  const { archived } = useArchivedTasks()
  const listInSidebar = useAgentsInSidebar()

  const selected = tasks.find((t) => t.id === selectedId)
  const selectedArchived = selected === undefined ? archived.find((t) => t.id === selectedId) : undefined
  const view = useShownWorkspace(selected ?? selectedArchived, tasks, archived)
  const listed = view.shownId !== null
  const inLayout = useLayoutShows(layout, { id: selectedId, listed: selected !== undefined, loaded })
  const handoff = useHandoff()
  const handing = layout === null && handoff !== null && handoff === selectedId

  const detail = () => {
    if (selectedId === NEW || (selectedId === null && layout === null) || handing) {
      return <StartPage routeId={selectedId} />
    }
    if (layout !== null && inLayout) {
      const Layout = layout.view
      return (
        <Layout
          tasks={view.tasks}
          loaded={loaded && listed}
          routeId={selectedId}
          subId={subId}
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
        <ListPane detailOpen={selectedId !== null} pane={PANES.agents} label="Resize agent list">
          <AgentList selectedId={selectedId} />
        </ListPane>
      )}
      <DetailPane detailOpen={selectedId !== null}>
        <ErrorBoundary name="This agent" resetKey={`${selectedId ?? ''}/${subId ?? ''}`}>
          {detail()}
        </ErrorBoundary>
      </DetailPane>
    </div>
  )
}
