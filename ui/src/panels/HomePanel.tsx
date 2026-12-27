import type { HomeSummary } from '@seti/shared'
import { Orbit, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { CalmPageBar, PAGE_TITLE } from '@/components/CalmPageBar'
import { Button } from '@/components/ui/button'
import { useArchivedTasks, useTasks } from '@/hooks/useTasks'
import { navigate } from '@/lib/route'
import { openStartPage } from '@/lib/start-context'
import { subtaskRouteId } from '@/lib/subtasks'
import { AgentBoard } from '@/panels/home/AgentBoard'
import { FirstDayCard } from '@/panels/home/FirstDayCard'
import { ForgottenGroup } from '@/panels/home/ForgottenGroup'
import { GraphToolbar } from '@/panels/home/GraphToolbar'
import { GraphView } from '@/panels/home/GraphView'
import { HomeMetrics } from '@/panels/home/HomeMetrics'
import { NeedsYouStrip } from '@/panels/home/NeedsYouStrip'
import { NodeCard, type CardContext } from '@/panels/home/NodeCard'
import { SetupCaution } from '@/panels/home/SetupCaution'
import { buildGraph, sourceOf, type GraphModel, type GraphNodeSpec } from '@/panels/home/graph-model'
import { useGraphFilters } from '@/panels/home/useGraphFilters'
import { useHome } from '@/panels/home/useHome'
import { HomeLayoutToggles } from '@/panels/tasks/LayoutToggles'

/** Where a node opens: its agent, a channel's card, or the agent a thread or desk wakes. */
function openTarget(node: GraphNodeSpec, summary: HomeSummary | null): (() => void) | null {
  const source = sourceOf(node, summary)
  const channel = source?.channel_id ?? null
  if (channel !== null) {
    return () => {
      navigate('settings', `channels/${channel}`)
    }
  }
  const taskId = source === undefined ? node.taskId : (source.wakes[0]?.task_id ?? null)
  if (taskId === null) {
    return null
  }
  const route = node.subagent === null ? taskId : subtaskRouteId(taskId, node.subagent)
  return () => {
    navigate('agents', route)
  }
}

function graphLabel(model: GraphModel): string {
  const count = (kind: GraphNodeSpec['kind']) => model.nodes.filter((node) => node.kind === kind).length
  const running = model.nodes.filter((node) => node.status === 'running').length
  return `Graph of ${String(count('agent'))} agents, ${String(running)} running, with ${String(count('repo'))} repos, ${String(count('source'))} sources and ${String(count('subagent'))} subagents running`
}

function EmptyGraph() {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
      <span
        aria-hidden
        className="size-11 items-center justify-center rounded-xl bg-secondary text-muted-foreground flex"
      >
        <Orbit className="size-5" />
      </span>
      <p className="text-sm text-muted-foreground">
        No agents yet. Each agent you start shows here with its repos and tools.
      </p>
      <Button
        className="pointer-events-auto h-8 rounded-lg px-3.5 text-ui"
        onClick={() => {
          openStartPage()
        }}
      >
        <Plus />
        New agent
      </Button>
    </div>
  )
}

/** The landing page: a live graph of agents and what they reach, and what they shipped. */
export function HomePanel() {
  const { tasks, loaded } = useTasks()
  const { archived, loaded: archivedLoaded } = useArchivedTasks()
  const hasAgents = tasks.length > 0 || archived.length > 0
  const { summary } = useHome()
  const [filters, setFilter] = useGraphFilters()
  const [highlight, setHighlight] = useState<string | null>(null)
  const [fitSignal, setFitSignal] = useState(0)
  const model = useMemo(() => buildGraph({ tasks, archived, summary, filters }), [tasks, archived, summary, filters])
  const ctx = useMemo<CardContext>(
    () => ({
      tasks: new Map([...archived, ...tasks].map((task) => [task.id, task])),
      stats: new Map(summary?.agents.map((agent) => [agent.task_id, agent])),
      summary,
      model,
    }),
    [tasks, archived, summary, model],
  )
  const boardTasks = useMemo(
    () => new Map([...(filters.archived ? archived : []), ...tasks].map((task) => [task.id, task])),
    [tasks, archived, filters.archived],
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <CalmPageBar
        title="Home"
        heading={
          <>
            <h1 className={PAGE_TITLE}>Home</h1>
            {hasAgents && <SetupCaution />}
          </>
        }
        actions={
          <div className="flex items-center">
            <GraphToolbar
              filters={filters}
              onChange={setFilter}
              onFit={() => {
                setFitSignal((n) => n + 1)
              }}
            />
            <HomeLayoutToggles />
          </div>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col max-md:overflow-y-auto">
        {loaded && <NeedsYouStrip tasks={tasks} />}
        {loaded && archivedLoaded && !hasAgents && <FirstDayCard />}
        <div className="flex min-h-0 flex-1 max-md:flex-none max-md:flex-col">
          <div className="relative flex min-h-0 min-w-0 flex-1 max-md:h-[56dvh] max-md:flex-none">
            <GraphView
              className="flex-1"
              model={model}
              label={graphLabel(model)}
              highlight={highlight}
              fitSignal={fitSignal}
              onOpen={(node) => {
                openTarget(node, summary)?.()
              }}
              renderCard={(node, pinned, close) => (
                <NodeCard
                  node={node}
                  ctx={ctx}
                  onOpen={pinned ? openTarget(node, summary) : null}
                  onClose={pinned ? close : null}
                />
              )}
            />
            {loaded && tasks.length === 0 && !filters.archived && <EmptyGraph />}
          </div>
          <aside
            aria-label="Metrics"
            className="flex w-80 shrink-0 flex-col overflow-y-auto border-l border-border max-md:w-full max-md:overflow-visible max-md:border-t max-md:border-l-0 gap-5 px-4 py-5"
          >
            <ForgottenGroup
              tasks={tasks}
              onOpen={(taskId) => {
                navigate('agents', taskId)
              }}
            />
            {summary === null ? (
              <p className="text-xs text-muted-foreground">Counting what shipped...</p>
            ) : (
              <>
                <HomeMetrics summary={summary} />
                <AgentBoard
                  stats={summary.agents}
                  tasks={boardTasks}
                  onOpen={(taskId) => {
                    navigate('agents', taskId)
                  }}
                  onHighlight={setHighlight}
                />
              </>
            )}
          </aside>
        </div>
      </div>
    </div>
  )
}
