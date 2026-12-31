import { listedStatus, modelLabel, RUNTIME_NAMES, type SubtaskBrief, type TaskListEntry } from '@seti/shared'
import { memo } from 'react'
import { Hint } from '@/components/Hint'
import { VirtualList } from '@/components/VirtualList'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { plainLine } from '@/components/markdown-text/parsed'
import { useNow } from '@/hooks/useNow'
import { navigate } from '@/lib/route'
import type { SubagentRow } from '@/lib/subagent-rows'
import { SUBTASK_LABEL, subtaskElapsed, subtaskRouteId, type SubagentMark } from '@/lib/subtasks'
import { cn } from '@/lib/utils'
import { SubtaskLight } from '@/panels/tasks/StatusPill'
import { UnseenDot } from '@/panels/tasks/UnseenDot'
import { reasonLine } from '@/panels/tasks/status-label'

const INDENT_PX = 12

const LINE = 'px-5 max-md:px-3 in-data-agent-frame:px-2'

const ROW = cn(
  LINE,
  'focus-ring-inset flex w-full items-center gap-2 py-1 text-left text-xs hover:bg-accent pointer-coarse:min-h-11',
)

/** A row's height before it is measured; the phone's touch rows measure taller. */
const ROW_PX = 24

const SIDE = 'shrink-0 text-meta text-muted-foreground tabular-nums'

interface SubtaskRowProps {
  taskId: string
  subtask: SubtaskBrief
  depth: number
  selected: boolean
  onPick: () => void
}

const SubtaskRow = memo(function SubtaskRowView({ taskId, subtask, depth, selected, onPick }: SubtaskRowProps) {
  const now = useNow(subtask.status === 'running')
  const elapsed = subtaskElapsed(subtask, now)
  return (
    <button
      type="button"
      data-testid="subagent-row"
      aria-current={selected ? 'page' : undefined}
      onClick={() => {
        onPick()
        navigate('agents', subtaskRouteId(taskId, subtask.tool_use_id))
      }}
      className={cn(ROW, selected && 'agent-tint bg-accent')}
    >
      {depth > 0 && <span aria-hidden className="shrink-0" style={{ width: depth * INDENT_PX }} />}
      <SubtaskLight status={subtask.status} />
      <MarkdownLine text={subtask.description} className="min-w-0 flex-1 truncate" />
      {elapsed !== null && <span className={SIDE}>{elapsed}</span>}
    </button>
  )
})

const workerModel = (worker: TaskListEntry) => {
  const model = worker.model ?? worker.requested_model
  return model === null ? RUNTIME_NAMES[worker.runtime] : modelLabel(model)
}

/** The runtime and model, the mark, and why it waits, for the row's tooltip. */
function workerHint(worker: TaskListEntry, mark: SubagentMark): string {
  const runtime = RUNTIME_NAMES[worker.runtime]
  const model = workerModel(worker)
  const reason = reasonLine(worker, listedStatus(worker))
  return [
    model === runtime ? runtime : `${runtime}, ${model}`,
    SUBTASK_LABEL[mark],
    reason === null ? null : plainLine(reason),
  ]
    .filter((line) => line !== null)
    .join('\n')
}

interface WorkerRowProps {
  worker: TaskListEntry
  mark: SubagentMark
  onPick: () => void
}

/** An agent this one started, as a subagent row that opens its own chat and names its model. */
const WorkerRow = memo(function WorkerRowView({ worker, mark, onPick }: WorkerRowProps) {
  return (
    <Hint slow text={workerHint(worker, mark)}>
      <button
        type="button"
        data-testid="subagent-row"
        data-worker-id={worker.id}
        onClick={() => {
          onPick()
          navigate('agents', worker.id)
        }}
        className={ROW}
      >
        <SubtaskLight status={mark} />
        <span className="min-w-0 flex-1 truncate">{worker.title}</span>
        {worker.unseen && <UnseenDot />}
        <span className={cn(SIDE, 'max-w-[12ch] truncate')}>{workerModel(worker)}</span>
      </button>
    </Hint>
  )
})

interface ListProps {
  taskId: string
  rows: readonly SubagentRow[]
  /** The subagent open in the view, marked in the list. */
  selected: string | null
  id?: string
  className?: string
  onPick?: () => void
}

const NOTHING = () => undefined
const rowKey = (row: SubagentRow) => (row.kind === 'subtask' ? row.subtask.tool_use_id : row.worker.id)

/** One row per subagent and worker, in the same design; a click opens it. Long lists window. */
export function SubagentList({ taskId, rows, selected, id, className, onPick = NOTHING }: ListProps) {
  return (
    <VirtualList id={id} className={className} items={rows} itemKey={rowKey} estimate={ROW_PX}>
      {(row) =>
        row.kind === 'subtask' ? (
          <SubtaskRow
            taskId={taskId}
            subtask={row.subtask}
            depth={row.depth}
            selected={row.subtask.tool_use_id === selected}
            onPick={onPick}
          />
        ) : (
          <WorkerRow worker={row.worker} mark={row.mark} onPick={onPick} />
        )
      }
    </VirtualList>
  )
}
