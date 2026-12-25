import {
  listedStatus,
  runningSubtasks,
  type Subtask,
  type SubtaskBrief,
  type TaskDisplayStatus,
  type TaskListEntry,
  type TaskRewind,
} from '@seti/shared'
import { Bot, ChevronRight, Square } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { apiGet, apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Details } from '@/components/motion/Details'
import { Button } from '@/components/ui/button'
import { useNarrow } from '@/hooks/useMedia'
import { useNow } from '@/hooks/useNow'
import { useSubtaskStream } from '@/hooks/useSubtaskStream'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { CHEVRON_TURN } from '@/lib/motion'
import { subtaskElapsed } from '@/lib/subtasks'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { StatusPill } from '@/panels/tasks/StatusPill'
import { SubtaskPrs } from '@/panels/tasks/TaskPrs'
import { TranscriptPane } from '@/panels/tasks/TranscriptPane'
import { DetailSkeleton } from '@/panels/tasks/TranscriptSkeleton'
import { CalmSubtaskHeader } from '@/panels/tasks/calm/CalmSubtaskHeader'
import { CALM_COLUMN } from '@/panels/tasks/calm-classes'

const Markdown = lazy(async () => import('@/components/Markdown').then((m) => ({ default: m.Markdown })))

const NO_REWINDS: readonly TaskRewind[] = []

/** The subtask with its prompt and report, fetched again whenever its brief changes. */
function useSubtaskDetail(taskId: string, brief: SubtaskBrief | undefined, toolUseId: string) {
  const [detail, setDetail] = useState<Subtask | null>(null)
  const [missing, setMissing] = useState(false)
  const version = brief === undefined ? '' : [brief.status, brief.ended_at, brief.tool_use_ids.length].join(':')
  useEffect(() => {
    let current = true
    apiGet<Subtask>(`/tasks/${taskId}/subtasks/${toolUseId}`)
      .then((found) => {
        if (current) {
          setDetail(found)
        }
      })
      .catch(() => {
        if (current) {
          setMissing(true)
        }
      })
    return () => {
      current = false
    }
  }, [taskId, toolUseId, version])
  return { detail, missing }
}

function Report({ text }: { text: string }) {
  return (
    <Suspense fallback={<pre className="text-sm whitespace-pre-wrap">{text}</pre>}>
      <Markdown text={text} />
    </Suspense>
  )
}

function SubtaskFacts({ subtask, taskStatus }: { subtask: SubtaskBrief; taskStatus: TaskDisplayStatus }) {
  const now = useNow(subtask.status === 'running')
  const elapsed = subtaskElapsed(subtask, now)
  const { usage } = subtask
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span>{subtask.subagent_type ?? 'subagent'}</span>
      <span>{subtask.background ? 'background' : 'foreground'}</span>
      {elapsed !== null && <span className="tabular-nums">{elapsed}</span>}
      {usage !== null && (
        <span>
          {usage.tool_uses} tool uses | {(usage.total_tokens / 1000).toFixed(1)}k tokens
        </span>
      )}
      <span className="flex items-center gap-1">
        agent <StatusPill status={taskStatus} />
      </span>
    </div>
  )
}

function QuietWorker({ stream, subtask }: { stream: ReturnType<typeof useSubtaskStream>; subtask: SubtaskBrief }) {
  const live = stream.ready && !stream.failed && subtask.status === 'running'
  const now = useNow(live, 15000)
  const at = stream.messages.at(-1)?.created_at ?? subtask.started_at
  const minutes = Math.floor((now - Date.parse(at)) / 60000)
  if (!live || !Number.isFinite(minutes) || minutes < 10) {
    return null
  }
  return (
    <p role="status" className="px-4 py-2 text-meta text-muted-foreground">
      No new output from this worker for {minutes} minutes. Check for a pending request or a long command before
      stopping it.
    </p>
  )
}

function PromptDetails({ prompt }: { prompt: string }) {
  return (
    <Details className="group text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-muted-foreground">
        <ChevronRight className={cn('size-3.5 group-open:rotate-90', CHEVRON_TURN)} /> Prompt
      </summary>
      <pre className="mt-1 max-h-48 overflow-auto border-border whitespace-pre-wrap rounded-lg border bg-code px-3 py-2.5">
        {prompt}
      </pre>
    </Details>
  )
}

/** Stops the subagent through the SDK while the session that runs it is open. */
function StopButton({ taskId, toolUseId }: { taskId: string; toolUseId: string }) {
  const stop = async () => {
    await apiPost(`/tasks/${taskId}/subtasks/${toolUseId}/stop`).catch((e: unknown) => toast.error(errorText(e)))
  }
  return (
    <Hint text="Stop this subagent; the parent agent keeps running">
      <Button
        variant="outline"
        size="sm"
        aria-label="Stop subagent"
        className="rounded-lg pointer-coarse:h-10"
        onClick={() => void stop()}
      >
        <Square />
        Stop
      </Button>
    </Hint>
  )
}

interface HeaderProps {
  task: TaskListEntry
  subtask: SubtaskBrief
  parent: SubtaskBrief | undefined
  taskStatus: TaskDisplayStatus
  prompt: string | null
}

/** The subagent header and, under it, its facts, its PRs and the prompt it was given. */
function SubtaskTop({ task, subtask, parent, taskStatus, prompt }: HeaderProps) {
  const narrow = useNarrow()
  const canStop = subtask.status === 'running' && subtask.sdk_task_id !== null
  return (
    <>
      <CalmSubtaskHeader
        task={task}
        subtask={subtask}
        parent={parent}
        narrow={narrow}
        stop={canStop ? <StopButton taskId={task.id} toolUseId={subtask.tool_use_id} /> : null}
      />
      <div
        data-slot="subtask-facts"
        className="shrink-0 space-y-1 border-b border-border px-[1.375rem] py-2 max-md:px-3 dense:px-3"
      >
        <SubtaskFacts subtask={subtask} taskStatus={taskStatus} />
        <SubtaskPrs task={task} subtask={subtask} />
        {prompt !== null && prompt !== '' && <PromptDetails prompt={prompt} />}
      </div>
    </>
  )
}

/** The subagent's report as the parent got it, in a card. */
function ReportCard({ text }: { text: string }) {
  return (
    <div
      className="mt-3 space-y-1 rounded-card border border-border bg-card px-4.5 py-3.5"
      data-testid="subtask-report"
    >
      <div className="text-xs font-semibold text-muted-foreground">Report</div>
      <Report text={text} />
    </div>
  )
}

/** Says the view is read-only, in a note under the column. */
function ReadOnlyNote() {
  return (
    <p className="mx-8 mb-4.5 flex shrink-0 items-center gap-2.5 rounded-xl bg-accent px-4 py-3 text-sm text-muted-foreground max-md:mx-2.5 max-md:mb-2 md:mx-auto md:w-[calc(100%-4rem)] md:max-w-reading">
      <Bot aria-hidden className="size-4 shrink-0" />
      Read-only. The parent agent directs this subagent; message the parent agent to change its work.
    </p>
  )
}

/** While the subagent loads, or once it turns out not to be in the agent. */
function NotYet({ missing }: { missing: boolean }) {
  if (!missing) {
    return <DetailSkeleton />
  }
  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      This subagent is not in the agent.
    </div>
  )
}

const ROOT = '@container/agent flex h-full min-h-0 flex-col'

function emptyNote(subtask: SubtaskBrief): string {
  return subtask.status === 'unknown'
    ? 'This transcript holds no messages of this subagent.'
    : 'No messages from this subagent yet.'
}

interface SubtaskViewProps {
  task: TaskListEntry
  toolUseId: string
  onSubtasks: (taskId: string, subtasks: readonly SubtaskBrief[]) => void
}

/** A subagent's own transcript, read-only: its parent agent directs it. */
export function SubtaskView({ task, toolUseId, onSubtasks }: SubtaskViewProps) {
  const stream = useSubtaskStream(task.id, toolUseId)
  const { subtasks } = stream
  const brief = subtasks.find((subtask) => subtask.tool_use_id === toolUseId)
  const { detail, missing } = useSubtaskDetail(task.id, brief, toolUseId)
  const listed = task.running_subtasks.find((subtask) => subtask.tool_use_id === toolUseId)
  const current = brief ?? detail ?? listed
  const parent = subtasks.find((subtask) => subtask.tool_use_id === current?.parent_tool_use_id)

  useEffect(() => {
    if (subtasks.length > 0) {
      onSubtasks(task.id, subtasks)
    }
  }, [task.id, subtasks, onSubtasks])

  if (current === undefined) {
    return <NotYet missing={missing} />
  }

  const report = detail?.result ?? null
  const running = subtasks.length > 0 ? runningSubtasks(subtasks) : task.subtask_counts.running
  const top = {
    task,
    subtask: current,
    parent,
    taskStatus: listedStatus({ ...task, status: stream.status ?? task.status }, running),
    prompt: detail?.prompt ?? null,
  }
  return (
    <div {...agentColorAttr(task.color)} className={ROOT}>
      <SubtaskTop {...top} />
      <QuietWorker stream={stream} subtask={current} />
      <TranscriptPane
        taskId={task.id}
        stream={stream}
        rewinds={NO_REWINDS}
        running={current.status === 'running'}
        subtasks={subtasks}
        subagentRows
        contentClassName={CALM_COLUMN}
        load={{ pending: !stream.ready, failed: stream.failed, onRetry: stream.retry }}
      >
        {stream.ready && stream.messages.length === 0 && !stream.hasOlder && (
          <p className="text-xs text-muted-foreground">{emptyNote(current)}</p>
        )}
        {report !== null && <ReportCard text={report} />}
      </TranscriptPane>
      <ReadOnlyNote />
    </div>
  )
}
