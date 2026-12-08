import { listedStatus, RUNTIME_NAMES, type TaskListEntry } from '@seti/shared'
import { Hint } from '@/components/Hint'
import { useNow } from '@/hooks/useNow'
import { navigate } from '@/lib/route'
import type { SubagentRow } from '@/lib/subagent-rows'
import { SUBTASK_LABEL, subtaskElapsed, subtaskRouteId, type SubagentMark } from '@/lib/subtasks'
import { cn } from '@/lib/utils'
import { SubtaskLight } from '@/panels/tasks/StatusPill'
import { UnseenDot } from '@/panels/tasks/UnseenDot'
import { reasonLine } from '@/panels/tasks/status-label'

const INDENT_PX = 12

export const LINE = 'px-5 max-md:px-3 in-data-agent-frame:px-2'

const ROW = cn(
  LINE,
  'flex w-full items-center gap-2 py-1 text-left text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11',
)

const SIDE = 'shrink-0 text-2xs text-muted-foreground tabular-nums'

interface SubtaskRowProps {
  taskId: string
  row: Extract<SubagentRow, { kind: 'subtask' }>
  selected: boolean
  onPick: () => void
}

function SubtaskRow({ taskId, row, selected, onPick }: SubtaskRowProps) {
  const { subtask, depth } = row
  const now = useNow(subtask.status === 'running')
  const elapsed = subtaskElapsed(subtask, now)
  return (
    <li>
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
        <span className="min-w-0 flex-1 truncate">{subtask.description}</span>
        {elapsed !== null && <span className={SIDE}>{elapsed}</span>}
      </button>
    </li>
  )
}

const workerModel = (worker: TaskListEntry) => worker.model ?? worker.requested_model ?? RUNTIME_NAMES[worker.runtime]

/** The runtime and model, the mark, and why it waits, for the row's tooltip. */
function workerHint(worker: TaskListEntry, mark: SubagentMark): string {
  const runtime = RUNTIME_NAMES[worker.runtime]
  const model = workerModel(worker)
  const reason = reasonLine(worker, listedStatus(worker))
  return [model === runtime ? runtime : `${runtime}, ${model}`, SUBTASK_LABEL[mark], reason]
    .filter((line) => line !== null)
    .join('\n')
}

interface WorkerRowProps {
  row: Extract<SubagentRow, { kind: 'worker' }>
  onPick: () => void
}

/** An agent this one started, as a subagent row that opens its own chat and names its model. */
function WorkerRow({ row, onPick }: WorkerRowProps) {
  const { worker, mark } = row
  return (
    <li>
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
    </li>
  )
}

interface ListProps {
  taskId: string
  rows: readonly SubagentRow[]
  /** The subagent open in the view, marked in the list. */
  selected: string | null
  id?: string
  className?: string
  onPick?: () => void
}

/** One row per subagent and worker, in the same design; a click opens it. */
export function SubagentList({ taskId, rows, selected, id, className, onPick = () => undefined }: ListProps) {
  return (
    <ul id={id} className={cn('overflow-y-auto', className)}>
      {rows.map((row) =>
        row.kind === 'subtask' ? (
          <SubtaskRow
            key={row.subtask.tool_use_id}
            taskId={taskId}
            row={row}
            selected={row.subtask.tool_use_id === selected}
            onPick={onPick}
          />
        ) : (
          <WorkerRow key={row.worker.id} row={row} onPick={onPick} />
        ),
      )}
    </ul>
  )
}
