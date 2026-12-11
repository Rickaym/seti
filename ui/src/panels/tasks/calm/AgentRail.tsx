import { memo, useMemo, useRef } from 'react'
import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import { glyphName } from '@/components/glyph-name'
import { useArchivedTasks, useTasks } from '@/hooks/useTasks'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { byState, listedGroups, type AgentRow } from '@/panels/tasks/agent-list'
import { useLiveSubtasks } from '@/panels/tasks/live-subtasks'
import { useAgentRows } from '@/panels/tasks/useAgentRows'
import { useShownWorkspace } from '@/panels/tasks/workspaces/useShownWorkspace'
import { AgentTick } from './AgentTick'
import { CALM_SELECTED } from './row-style'
import { useRowArrows } from './useRowArrows'

const RailAgent = memo(function RailAgentView({ row, selected }: { row: AgentRow; selected: boolean }) {
  const { task, status } = row
  const state = glyphName(status)
  return (
    <Hint text={`${task.title}\n${state}`} side="right">
      <button
        type="button"
        data-row-nav=""
        data-task-id={task.id}
        aria-label={`${task.title}, ${state}`}
        aria-current={selected ? 'true' : undefined}
        {...agentColorAttr(task.color)}
        onClick={() => {
          navigate('agents', task.id)
        }}
        className={cn(
          'focus-ring relative flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-accent active:bg-accent/70 pointer-coarse:size-11',
          selected && CALM_SELECTED,
        )}
      >
        <AgentTick color={task.color} selected={selected} className="top-1/2 -translate-y-1/2" />
        <StatusGlyph state={status} label={null} />
      </button>
    </Hint>
  )
})

/** The collapsed sidebar's agents: each as its glyph, in the list's order, named in a tooltip. */
export function AgentRail({ selectedId }: { selectedId: string | null }) {
  const { tasks } = useTasks()
  const { archived } = useArchivedTasks()
  const live = useLiveSubtasks()
  const view = useShownWorkspace(
    tasks.find((task) => task.id === selectedId) ?? archived.find((task) => task.id === selectedId),
    tasks,
    archived,
  )
  const rows = useAgentRows(view.tasks, live, selectedId)
  const ordered = useMemo(() => {
    const { needsYou, others } = listedGroups(rows, '')
    const { running, idle } = byState(others)
    return [...needsYou, ...running, ...idle]
  }, [rows])
  const list = useRef<HTMLElement>(null)
  useRowArrows(list)
  return (
    <nav ref={list} aria-label="Agents" hidden={ordered.length === 0} className="flex flex-col items-center gap-0.5">
      {ordered.map((row) => (
        <RailAgent key={row.task.id} row={row} selected={row.task.id === selectedId} />
      ))}
    </nav>
  )
}
