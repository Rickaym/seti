import type { WireRow, ShellProgress, Task } from '@seti/shared'
import { useEffect, useMemo, type ComponentProps } from 'react'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { usePendingSends } from '@/hooks/usePendingSends'
import { useTranscriptBlocks } from '@/hooks/useTranscriptBlocks'
import { confirmedIds } from '@/lib/pending-sends'
import { CompactingNote } from '@/panels/tasks/CompactingNote'
import { Composer } from '@/panels/tasks/Composer'
import { DiskWaitNotice } from '@/panels/tasks/DiskWaitNotice'
import { TaskFailure } from '@/panels/tasks/FailureNotice'
import { LimitWaitNotice } from '@/panels/tasks/LimitWaitNotice'
import { PendingSends } from '@/panels/tasks/PendingSends'
import { QuickReplies } from '@/panels/tasks/QuickReplies'
import { RequestCards } from '@/panels/tasks/RequestCards'
import { ShellLive } from '@/panels/tasks/ShellEntry'
import { QueuedInputs } from '@/panels/tasks/TaskInputs'
import { TranscriptPane } from '@/panels/tasks/TranscriptPane'
import { WaitingRequests } from '@/panels/tasks/WaitingRequests'
import { CALM_COLUMN } from '@/panels/tasks/calm-classes'
import type { CommandHost } from '@/panels/tasks/commands/types'
import { StartingLine } from '@/panels/tasks/start/StartingLine'
import { firstTurnStarting, STARTING } from '@/panels/tasks/start/launch'

type TranscriptProps = ComponentProps<typeof TranscriptPane>

const NONE: ReadonlySet<string> = new Set()

/** The task's unsent messages that the transcript rows do not hold yet; the rest are dropped. */
function usePendingRows(taskId: string, rows: TranscriptProps['stream']['messages']) {
  const { store, sends, added } = usePendingSends(taskId)
  const waiting = sends.length > 0
  const confirmed = useMemo(() => (waiting ? confirmedIds(rows) : NONE), [waiting, rows])
  const shown = useMemo(() => sends.filter((send) => !confirmed.has(send.clientId)), [sends, confirmed])
  useEffect(() => {
    store.confirm(confirmed)
  }, [store, confirmed])
  return { store, unsent: { rows: <PendingSends sends={shown} store={store} />, count: shown.length, added } }
}

interface AgentChatProps {
  task: Task
  status: Task['status']
  /** What the transcript shows: its rows, rewinds, subagents, loading state and find marks. */
  transcript: Pick<TranscriptProps, 'stream' | 'rewinds' | 'subtasks' | 'load' | 'find'>
  messages: readonly WireRow[]
  shell: ShellProgress | null
  /** Changes each time the agent's permission requests may have changed. */
  permissions: number
  /** Whether the agent's Requests drawer is open, which then holds its questions instead. */
  requestsOpen: boolean
  /** When the conversation started compacting, while it does. */
  compacting: string | null
  draft: string
  onDraftChange: (draft: string) => void
  /** The agent and what its view lends the composer's setting commands. */
  host: CommandHost
  /** Stops the turn or the shell command. */
  onStop: () => void
  /** The plan's step under way, a quiet caption after the last line while the turn runs. */
  step: string | null
}

/** The agent's transcript, the updates it has not read and the composer below. */
export function AgentChat({
  task,
  status,
  transcript,
  messages,
  shell,
  permissions,
  requestsOpen,
  compacting,
  draft,
  onDraftChange,
  host,
  onStop,
  step,
}: AgentChatProps) {
  const running = status === 'running'
  const { store, unsent } = usePendingRows(task.id, transcript.stream.messages)
  const blocks = useTranscriptBlocks(task.id)
  return (
    <>
      <TranscriptPane
        taskId={task.id}
        {...transcript}
        unsent={unsent}
        blocks={blocks}
        running={running}
        contentClassName={CALM_COLUMN}
        empty="No messages yet. A reply below starts this agent's first turn."
      >
        {step !== null && (
          <p data-testid="plan-now" className="mt-2 truncate text-xs text-muted-foreground">
            <MarkdownLine text={step} />
          </p>
        )}
        <RequestCards taskId={task.id} blocked={task.blocked} version={permissions} />
        {!requestsOpen && <WaitingRequests taskId={task.id} title={task.title} />}
        {task.asking && status === 'idle' && (
          <QuickReplies key={task.updated_at} taskId={task.id} messages={messages} />
        )}
        {(status === 'error' || status === 'interrupted') && (
          <TaskFailure
            task={task}
            status={status}
            messages={messages}
            onChanged={host.onChanged}
            openSettings={host.openSettings}
          />
        )}
        {status === 'waiting' &&
          (task.disk_wait === null ? (
            <LimitWaitNotice task={task} onChanged={host.onChanged} />
          ) : (
            <DiskWaitNotice taskId={task.id} wait={task.disk_wait} onChanged={host.onChanged} />
          ))}
        {compacting !== null && <CompactingNote since={compacting} />}
        {shell !== null && (
          <div className="mt-3">
            <ShellLive progress={shell} />
          </div>
        )}
        {firstTurnStarting(running, messages, unsent.count) && <StartingLine text={STARTING} />}
      </TranscriptPane>
      <QueuedInputs task={task} messages={messages} running={running} />
      <Composer
        host={host}
        agentRunning={running}
        compacting={compacting !== null}
        shellRunning={shell !== null}
        draft={draft}
        onDraftChange={onDraftChange}
        sends={store}
        onStop={onStop}
      />
    </>
  )
}
