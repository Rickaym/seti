import {
  listedStatus,
  needsYou,
  runningSubtasks,
  type RewindResult,
  type SubtaskBrief,
  type Task,
  type TaskDisplayStatus,
  type TaskListEntry,
} from '@seti/shared'
import { Square } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiPost, errorText } from '@/api'
import { ChatFindBar } from '@/components/ChatFindBar'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { RuntimeBadge } from '@/components/RuntimeBadge'
import { useCommands } from '@/components/palette/useCommands'
import { useCalmLayout } from '@/components/theme/layout'
import { useConfirm } from '@/components/ui/confirm-context'
import { useCapabilities } from '@/hooks/useCapabilities'
import { useChatFindIn } from '@/hooks/useChatFind'
import { useDraft } from '@/hooks/useDraft'
import { useEscapeKeys } from '@/hooks/useEscapeKeys'
import { useNarrow } from '@/hooks/useMedia'
import { useRenderTurn } from '@/hooks/useRenderTurn'
import { useTailWindow } from '@/hooks/useTailWindow'
import { useTaskRewinds } from '@/hooks/useTaskRewinds'
import { useTaskStream, type TaskStream } from '@/hooks/useTaskStream'
import { refreshTaskLists } from '@/hooks/useTasks'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { compactingSince } from '@/lib/compacting'
import { taskDraftKey } from '@/lib/drafts'
import { PANEL, usePanelActions } from '@/lib/panels'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { FilesSplit } from '@/panels/files/FilesSplit'
import { useFilesPane } from '@/panels/files/useFilesPane'
import { ProcessesSheet } from '@/panels/processes/ProcessesPanel'
import { useAgentProcesses } from '@/panels/processes/useAgentProcesses'
import { useRequestsPane } from '@/panels/requests/useRequestsPane'
import { AgentChat } from '@/panels/tasks/AgentChat'
import { AgentDockArea } from '@/panels/tasks/AgentDock'
import { AgentHeader } from '@/panels/tasks/AgentHeader'
import { BypassBadge } from '@/panels/tasks/BypassToggle'
import { FallbackMark } from '@/panels/tasks/FallbackMark'
import { RewindDialog } from '@/panels/tasks/RewindDialog'
import { StatusLight, StatusPill } from '@/panels/tasks/StatusPill'
import { TaskSettings } from '@/panels/tasks/TaskSettings'
import { HeaderUnseenDot } from '@/panels/tasks/UnseenDot'
import type { ActionHandlers } from '@/panels/tasks/agent-actions'
import { useAgentFrame, type AgentFrame } from '@/panels/tasks/agent-frame'
import { diffOpenerOf, panelOpeners, rightPanel, useAgentPanel } from '@/panels/tasks/agent-panel'
import { HeaderState } from '@/panels/tasks/calm/HeaderState'
import type { CommandHost, SettingsRequest } from '@/panels/tasks/commands/types'
import { planPlaces } from '@/panels/tasks/plan-places'
import { waitKind } from '@/panels/tasks/status-label'
import { DiffOpenerContext } from '@/panels/tasks/turn-edits'
import { useCompactingResync } from '@/panels/tasks/useCompactingResync'
import { useMarkSeen } from '@/panels/tasks/useMarkSeen'
import { usePin } from '@/panels/tasks/usePin'
import { useAgentHasTerminal } from '@/panels/terminal/terminal-sources'

/** Find floats at the top right of the Calm reading area instead of taking a row. */
const CALM_FIND =
  'absolute top-2.5 right-6 w-90 max-w-[calc(100%-1.5rem)] rounded-xl border border-input bg-card py-1 shadow-md max-md:right-3'

/** Rows a framed agent view renders at first; scrolling up reveals the rest of what is loaded. */
const PANEL_ROWS = 60

/** A framed view's newest rows, rendered in turn so frames do not all render at once. */
function usePanelRows(stream: TaskStream, frame: AgentFrame | null) {
  const rows = useTailWindow(stream, frame === null ? null : PANEL_ROWS)
  const turn = useRenderTurn(frame !== null && stream.ready, frame?.focused === true)
  return { rows, pending: !stream.ready || (frame !== null && !turn) }
}

/** The view's root; alone or in Calm it is the container its header and chat fold by. */
const rootClass = (calm: boolean, frame: AgentFrame | null) =>
  cn('flex h-full min-h-0 min-w-0 flex-1 flex-col', (calm || frame === null) && '@container/agent')

interface TaskDetailProps {
  task: TaskListEntry
  onChanged: () => void
  /** Receives the task's subtasks each time its stream reports them. */
  onSubtasks: (taskId: string, subtasks: readonly SubtaskBrief[]) => void
}

/** Offers stopping the agent or its shell command in the palette while either runs. */
function useStopCommand(
  task: Task,
  { busy, shell }: { busy: boolean; shell: boolean },
  stop: () => Promise<void>,
): void {
  const confirm = useConfirm()
  const what = shell ? 'shell command' : 'agent'
  useCommands([
    {
      id: 'agent.stop',
      title: `Stop ${what}`,
      detail: task.title,
      icon: Square,
      group: 'Current agent',
      keywords: 'interrupt cancel halt',
      shortcut: 'Esc',
      when: (context) => busy && context.agent?.id === task.id,
      run: () => {
        const message = `Stop the ${what} of "${task.title}"?`
        void confirm({ message, confirmLabel: 'Stop', variant: 'destructive' }).then(async (ok) =>
          ok ? stop() : undefined,
        )
      },
    },
  ])
}

/** The view's colour, and a mark while the agent needs the user, which Calm's CSS reads. */
const viewMarks = (task: TaskListEntry, status: TaskDisplayStatus) => ({
  ...agentColorAttr(task.color),
  ...(needsYou(status) ? { 'data-needs-you': '' } : {}),
})

export function TaskDetail({ task, onChanged, onSubtasks }: TaskDetailProps) {
  const confirm = useConfirm()
  const stream = useTaskStream(task.id)
  const liveStatus = stream.status
  const status = liveStatus ?? task.status
  const busy = status === 'running' || stream.shell !== null
  const canRewind = useCapabilities(task)?.rewind !== false
  const root = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useDraft(taskDraftKey(task.id))
  const [rewinding, setRewinding] = useState(false)
  const filesPane = useFilesPane(task.id)
  const requestsPane = useRequestsPane(task.id, filesPane)
  const hasTerminal = useAgentHasTerminal(task.id)
  const narrow = useNarrow()
  const frame = useAgentFrame()
  const [calm] = useCalmLayout()
  const { rows, pending } = usePanelRows(stream, frame)
  const processes = useAgentProcesses(task.id, stream.session.open || hasTerminal, frame?.focused !== false)
  const panel = useAgentPanel({ calm, frame, taskId: task.id, files: filesPane, processes, requests: requestsPane })
  const openers = panelOpeners(panel, filesPane, processes)
  const pin = usePin(task, onChanged)
  const [titleDraft, setTitleDraft] = useState<string | null>(null)
  const { rewinds, reload: reloadRewinds } = useTaskRewinds(task.id, status)
  const compacting = useMemo(
    () => compactingSince(stream.messages, stream.fresh && status === 'running'),
    [stream.messages, stream.fresh, status],
  )
  useCompactingResync(compacting, stream.messages.at(-1)?.id, stream.resync)
  const { find, closeFind, marks } = useChatFindIn({
    path: `/tasks/${task.id}/search`,
    target: 'agent',
    toolRows: true,
    root,
    jumpTo: rows.jumpTo,
    backToLatest: stream.backToLatest,
    command: {
      id: 'agent.find',
      title: 'Search in this chat',
      detail: task.title,
      group: 'Current agent',
      when: (context) => context.agent?.id === task.id,
    },
  })

  useMarkSeen(task, status, liveStatus)
  useEffect(() => {
    if (liveStatus !== null) {
      onChanged()
    }
  }, [liveStatus, onChanged])

  const prLinks = stream.prLinks
  useEffect(() => {
    if (prLinks > 0) {
      onChanged()
    }
  }, [prLinks, onChanged])

  const subtasks = stream.subtasks
  const runningSubagents = subtasks.length > 0 ? runningSubtasks(subtasks) : task.subtask_counts.running
  useEffect(() => {
    if (subtasks.length > 0) {
      onSubtasks(task.id, subtasks)
    }
  }, [task.id, subtasks, onSubtasks])

  const archivedNow = stream.archived
  useEffect(() => {
    if (archivedNow !== null) {
      refreshTaskLists()
    }
  }, [archivedNow])

  const shellRunning = stream.shell !== null
  const stop = useCallback(async () => {
    const path = shellRunning ? `/tasks/${task.id}/shell/stop` : `/tasks/${task.id}/stop?queued=deliver`
    await apiPost(path).catch((e: unknown) => toast.error(errorText(e)))
  }, [task.id, shellRunning])

  const stopNow = useCallback(() => void stop(), [stop])

  useEscapeKeys({
    root,
    busy,
    onStop: stop,
    onRewind: useCallback(() => {
      setRewinding(canRewind)
    }, [canRewind]),
  })

  useStopCommand(task, { busy, shell: shellRunning }, stop)
  usePanelActions(root, { toggleFiles: openers.toggleFiles })

  const background = stream.session.background
  const [settingsRequest, setSettingsRequest] = useState<SettingsRequest | null>(null)
  const host = useMemo<CommandHost>(
    () => ({
      task,
      running: status === 'running',
      onChanged,
      openSettings: (target) => {
        setSettingsRequest({ target, at: Date.now() })
      },
      startRename: () => {
        setTitleDraft(task.title)
      },
    }),
    [task, status, onChanged],
  )
  const endSession = async () => {
    const work = background === 1 ? 'the background subagent or command' : `${String(background)} background jobs`
    if (!(await confirm({ message: `Stop ${work} of "${task.title}"?`, variant: 'destructive' }))) {
      return
    }
    await apiPost(`/tasks/${task.id}/session/end`).catch((e: unknown) => toast.error(errorText(e)))
  }

  const rewound = (result: RewindResult) => {
    setRewinding(false)
    reloadRewinds()
    onChanged()
    if (result.rewind.restore !== 'code') {
      setDraft(result.prompt)
    }
    const files = result.rewind.files_changed.length
    const restored = `Restored ${String(files)} ${files === 1 ? 'file' : 'files'}`
    toast.success(
      result.rewind.restore === 'code' ? restored : 'Rewound. Edit the prompt and send it to continue from there.',
    )
  }

  const shownStatus = listedStatus({ ...task, status }, runningSubagents)
  const light = <StatusLight status={shownStatus} place="header" subagents={runningSubagents} agent={task} />
  const badges = (
    <>
      <BypassBadge until={task.bypass_until} />
      <RuntimeBadge task={task} />
      <FallbackMark fallback={task.model_fallback} />
    </>
  )
  const todos = stream.todos ?? task.todos
  const plan = planPlaces({
    calm,
    running: status === 'running',
    taskId: task.id,
    todos,
    agent: shownStatus,
  })
  const pill = (
    <>
      <HeaderUnseenDot unseen={task.unseen} status={status} />
      {calm ? (
        <HeaderState
          task={task}
          status={shownStatus}
          subagents={runningSubagents}
          todos={todos}
          tile={frame !== null}
          requests={panel === null ? null : { pressed: panel.shown === 'requests', toggle: requestsPane.toggle }}
        />
      ) : (
        <StatusPill status={shownStatus} subagents={runningSubagents} wait={waitKind(task)} />
      )}
      {badges}
    </>
  )
  const settings = (compact = false) => (
    <ErrorBoundary name="Agent settings" kind="item">
      <TaskSettings
        task={task}
        onChanged={onChanged}
        busy={busy || background > 0}
        running={status === 'running'}
        compact={compact}
        fromMenu={calm && frame !== null}
        request={settingsRequest}
      />
    </ErrorBoundary>
  )
  const running = { busy, background, processes: processes.running }
  const handlers: ActionHandlers = {
    find: find.openFind,
    files: openers.files,
    processes: openers.processes,
    requests: requestsPane.toggle,
    pin: (pinned) => void pin(pinned),
    rename: () => {
      setTitleDraft(task.title)
    },
    settings: () => {
      setSettingsRequest({ target: 'general', at: Date.now() })
    },
    stop: () => void stop(),
    endBackground: () => void endSession(),
  }
  return (
    <FilesSplit taskId={task.id} pane={filesPane} requests={requestsPane} readOnly={false} panelled={panel !== null}>
      <div
        ref={root}
        {...viewMarks(task, shownStatus)}
        {...(frame === null ? PANEL : {})}
        className={rootClass(calm, frame)}
      >
        <AgentHeader
          task={task}
          onChanged={onChanged}
          frame={frame}
          narrow={narrow}
          status={shownStatus}
          pill={pill}
          light={light}
          subtasks={subtasks}
          titleDraft={titleDraft}
          onTitleDraft={setTitleDraft}
          settings={settings}
          running={running}
          shell={shellRunning}
          on={handlers}
          processes={processes}
          filesPane={filesPane}
          panel={panel}
          calm={calm}
          todos={todos}
        />
        {plan.strip}
        <ProcessesSheet taskId={task.id} processes={processes} held={panel !== null} />
        {calm ? (
          <div className="relative z-20 h-0">
            <ChatFindBar find={find} onClose={closeFind} className={CALM_FIND} />
          </div>
        ) : (
          <ChatFindBar find={find} onClose={closeFind} />
        )}
        <AgentDockArea
          task={task}
          sheet={narrow && frame === null}
          panel={rightPanel({ task, panel, files: filesPane, processes, requests: requestsPane, narrow })}
        >
          <DiffOpenerContext value={diffOpenerOf(panel)}>
            <AgentChat
              task={task}
              status={status}
              transcript={{
                stream: rows,
                rewinds,
                subtasks,
                load: { pending, failed: stream.failed, onRetry: stream.retry },
                find: marks,
              }}
              messages={stream.messages}
              shell={stream.shell}
              permissions={stream.permissions}
              requestsOpen={requestsPane.open}
              compacting={compacting}
              draft={draft}
              onDraftChange={setDraft}
              host={host}
              onStop={stopNow}
              step={plan.step}
            />
          </DiffOpenerContext>
        </AgentDockArea>
        {rewinding && (
          <RewindDialog
            taskId={task.id}
            onClose={() => {
              setRewinding(false)
            }}
            onRewound={rewound}
          />
        )}
      </div>
    </FilesSplit>
  )
}
