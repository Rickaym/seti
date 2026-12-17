import { costEstimated, DEFAULT_RUNTIME, RUNTIME_NAMES, type AgentCapabilities, type Task } from '@seti/shared'
import type { ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import { compactionGaps } from '@/lib/compaction-gaps'
import { NotOnRuntime } from '@/panels/tasks/NotOnRuntime'
import { OpinionSpend } from '@/panels/tasks/OpinionSpend'
import { Fields, Row } from '@/panels/tasks/SettingsFields'
import { PlannerFallback } from '@/panels/tasks/StartFacts'
import { TaskCompact } from '@/panels/tasks/TaskCompact'
import { TaskCost } from '@/panels/tasks/TaskCost'
import { TaskModel } from '@/panels/tasks/TaskModel'
import { RuntimeCannotStart, UnofferedModel } from '@/panels/tasks/UnofferedModel'

/** The runtime and what the agent started with, off the default runtime or with a picked model. */
function runtimeLine(task: Task): string | null {
  const other = task.runtime !== DEFAULT_RUNTIME
  const parts = [RUNTIME_NAMES[task.runtime], other ? null : task.requested_model, task.requested_effort]
  const picked = parts.filter((part) => part !== null)
  return other || picked.length > 1 ? picked.join(', ') : null
}

/** The compaction rule of the agent, or why its runtime takes none. */
export function CompactionRow({ taskId, caps }: { taskId: string; caps: AgentCapabilities | null }) {
  return caps === null || caps.compaction ? (
    <div className="space-y-1">
      <TaskCompact taskId={taskId} />
      <CompactionGaps caps={caps} />
    </div>
  ) : (
    <NotOnRuntime
      label={caps.label}
      reason={`${caps.label} compacts its context on its own; this rule does not apply.`}
    />
  )
}

/** The Session tab of the agent settings: model, cost, its settings (`children`), how it began. */
export function SessionFields({ task, running, children }: { task: Task; running: boolean; children: ReactNode }) {
  return (
    <Fields>
      {task.model !== null && (
        <Row label="Model">
          <TaskModel task={task} running={running} />
          <UnofferedModel task={task} />
        </Row>
      )}
      {runtimeLine(task) !== null && (
        <Row label="Runtime">
          <span className="inline-flex items-center gap-1.5" data-testid="task-runtime">
            <RuntimeIcon runtime={task.runtime} className="size-3.5 text-muted-foreground" />
            {runtimeLine(task)}
          </span>
          <RuntimeCannotStart task={task} />
        </Row>
      )}
      <Row label="Cost">
        <TaskCost cost={task.cost_usd} estimated={costEstimated(task.runtime)} />
        <OpinionSpend taskId={task.id} />
      </Row>
      {children}
      {task.setup?.planner === 'fallback' && (
        <Row label="Planner">
          <PlannerFallback setup={task.setup} />
        </Row>
      )}
      {task.source_session_id !== null && (
        <Row label="Imported from">
          <span className="font-mono">{task.source_session_id}</span>
        </Row>
      )}
    </Fields>
  )
}

/** A quiet note, with the detail in its tooltip, when the runtime honours only part of the rule. */
function CompactionGaps({ caps }: { caps: AgentCapabilities | null }) {
  const gaps = caps === null ? null : compactionGaps(caps.label, caps.compaction_ignores)
  if (caps === null || gaps === null) {
    return null
  }
  return (
    <Hint text={gaps}>
      <span className="text-meta text-muted-foreground">Partly on {caps.label}</span>
    </Hint>
  )
}
