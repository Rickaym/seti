import type { AgentTodo, SubtaskBrief, Task, TaskDisplayStatus, TaskListEntry } from '@seti/shared'
import { OctagonX, Pin, Square } from 'lucide-react'
import type { ReactNode } from 'react'
import { FindButton } from '@/components/ChatFindBar'
import { Hint } from '@/components/Hint'
import { DetailHeader } from '@/components/SplitPane'
import { ToggleButton } from '@/components/ToggleButton'
import { Button } from '@/components/ui/button'
import { ModHeaderActions } from '@/mods/ModHeaderActions'
import { AgentModTabs } from '@/mods/ModViewSheet'
import { FilesToggle } from '@/panels/files/FilesSplit'
import type { FilesPane } from '@/panels/files/useFilesPane'
import { ProcessesButton } from '@/panels/processes/ProcessesPanel'
import type { AgentProcessesState } from '@/panels/processes/useAgentProcesses'
import { AgentRequestsButton } from '@/panels/requests/AgentRequestsButton'
import { CompactAgentHeader } from '@/panels/tasks/CompactAgentHeader'
import { PhoneHeader } from '@/panels/tasks/PhoneHeader'
import { StatusLine } from '@/panels/tasks/StatusLine'
import { SubagentsButton } from '@/panels/tasks/SubagentStrip'
import { LinkPrButton, TaskPrs } from '@/panels/tasks/TaskPrs'
import { TaskTitle } from '@/panels/tasks/TaskTitle'
import type { ActionHandlers, Running } from '@/panels/tasks/agent-actions'
import type { AgentFrame } from '@/panels/tasks/agent-frame'
import type { AgentPanel } from '@/panels/tasks/agent-panel'
import { CalmAgentHeader, CalmFrameHeader } from '@/panels/tasks/calm/CalmAgentHeader'
import { CalmPhoneHeader } from '@/panels/tasks/calm/CalmPhoneHeader'
import { usePin } from '@/panels/tasks/usePin'

/** Most PRs the header row shows, fewer when they do not fit one line; the rest open from a list. */
const SHOWN_PRS = 4
const COMPACT_SHOWN_PRS = 2

const statusOf = (task: TaskListEntry) => task.blocked ?? task.status_line

/** The header's second row shows only for PRs or a status, never for Link PR alone. */
const hasMeta = (task: TaskListEntry) => task.pr_urls.length > 0 || statusOf(task) !== null

/** Link PR in the first row while the agent has no PRs; with some it ends their row instead. */
function HeaderLinkPr({ task, compact = false }: TaskMetaProps) {
  return task.pr_urls.length === 0 ? <LinkPrButton task={task} compact={compact} /> : null
}

interface TaskMetaProps {
  task: TaskListEntry
  /** Shows fewer PRs, for a narrow header. */
  compact?: boolean
}

/** The agent's PRs and its status line on one line. */
function TaskMeta({ task, compact = false }: TaskMetaProps) {
  return (
    <div className="flex min-w-0 items-center gap-x-3 text-xs text-muted-foreground">
      <TaskPrs task={task} limit={compact ? COMPACT_SHOWN_PRS : SHOWN_PRS} />
      <StatusLine text={statusOf(task)} className="min-w-[10ch] flex-1" />
    </div>
  )
}

/** Pins a long-running agent: listed first, and never archived or cleaned up on its own. */
function PinToggle({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const pin = usePin(task, onChanged)
  return (
    <ToggleButton
      pressed={task.pinned}
      onPressedChange={(pinned) => void pin(pinned)}
      icon={Pin}
      label="Pin"
      iconOnly
      wideLabel
      variant="ghost"
      hint={
        task.pinned
          ? 'Pinned: listed first and never archived or cleaned up on its own. Click to unpin.'
          : 'Pin this long-running agent: listed first and never archived or cleaned up on its own'
      }
    />
  )
}

interface AgentHeaderProps {
  task: TaskListEntry
  onChanged: () => void
  /** The frame the agent shows in, which gets the compact header. */
  frame: AgentFrame | null
  narrow: boolean
  /** The status as it shows, which the Calm phone header words. */
  status: TaskDisplayStatus
  /** The status pill with its unseen dot and badges. */
  pill: ReactNode
  /** The status as a small light, for the phone's one-row header. */
  light: ReactNode
  subtasks: readonly SubtaskBrief[]
  /** The title as it is being renamed, or null. */
  titleDraft: string | null
  onTitleDraft: (draft: string | null) => void
  settings: (compact?: boolean) => ReactNode
  running: Running
  /** A shell command runs rather than a turn, which Stop then ends. */
  shell: boolean
  on: ActionHandlers
  processes: AgentProcessesState
  filesPane: FilesPane
  /** The Calm right panel, which has the Calm header; null keeps the classic one. */
  panel: AgentPanel | null
  /** The Calm layout, whose frames get its compact header. */
  calm: boolean
  /** The agent's plan, whose progress the Calm phone header shows beside the state. */
  todos: readonly AgentTodo[]
}

/** The header in a frame: Calm's row at compact density, or the classic compact rows. */
function FrameHeader(props: AgentHeaderProps & { frame: AgentFrame }) {
  const { task, onChanged, frame, pill, subtasks, titleDraft, onTitleDraft, settings, running, on } = props
  if (props.calm) {
    return (
      <CalmFrameHeader
        task={task}
        title={
          <TaskTitle
            task={task}
            onChanged={onChanged}
            draft={titleDraft}
            onDraftChange={onTitleDraft}
            calm
            trailing={pill}
          />
        }
        subtasks={subtasks}
        settings={settings(true)}
        running={running}
        on={on}
      />
    )
  }
  return (
    <CompactAgentHeader
      task={task}
      frame={frame}
      title={<TaskTitle task={task} onChanged={onChanged} draft={titleDraft} onDraftChange={onTitleDraft} compact />}
      pill={pill}
      subagents={
        <>
          <AgentRequestsButton taskId={task.id} onToggle={on.requests} compact />
          <SubagentsButton taskId={task.id} subtasks={subtasks} compact />
          <HeaderLinkPr task={task} compact />
        </>
      }
      settings={settings(true)}
      running={running}
      on={on}
    >
      {hasMeta(task) ? <TaskMeta task={task} compact /> : undefined}
    </CompactAgentHeader>
  )
}

/** The agent's header: compact in a frame, a phone's own, Calm's one row, else the classic rows. */
function HeaderRows(props: AgentHeaderProps) {
  const { task, onChanged, frame, pill, subtasks, titleDraft, onTitleDraft, settings, running, on } = props
  const compactTitle = (
    <TaskTitle task={task} onChanged={onChanged} draft={titleDraft} onDraftChange={onTitleDraft} compact />
  )
  if (frame !== null) {
    return <FrameHeader {...props} frame={frame} />
  }
  const { panel } = props
  if (props.narrow && panel !== null) {
    return (
      <CalmPhoneHeader
        task={task}
        title={compactTitle}
        status={props.status}
        light={props.light}
        todos={props.todos}
        subtasks={subtasks}
        settings={settings()}
        running={running}
        on={on}
        panel={panel}
      />
    )
  }
  if (props.narrow) {
    return (
      <PhoneHeader
        task={task}
        title={compactTitle}
        light={props.light}
        subtasks={subtasks}
        settings={settings()}
        running={running}
        on={on}
      />
    )
  }
  if (panel !== null) {
    return (
      <CalmAgentHeader
        task={task}
        title={
          <TaskTitle
            task={task}
            onChanged={onChanged}
            draft={titleDraft}
            onDraftChange={onTitleDraft}
            calm
            trailing={pill}
          />
        }
        subtasks={subtasks}
        settings={settings()}
        running={running}
        on={on}
        panel={panel}
      />
    )
  }
  return (
    <DetailHeader
      actions={
        <>
          {running.busy && (
            <Hint text={props.shell ? 'Stop the shell command (Esc)' : 'Stop the agent (Esc)'}>
              <Button variant="outline" size="sm" onClick={on.stop}>
                <Square />
                Stop
              </Button>
            </Hint>
          )}
          {running.background > 0 && (
            <Button variant="outline" size="sm" onClick={on.endBackground}>
              <OctagonX className="mr-1.5 size-3.5" />
              Stop background work
            </Button>
          )}
          <AgentRequestsButton taskId={task.id} onToggle={on.requests} />
          <SubagentsButton taskId={task.id} subtasks={subtasks} />
          <FindButton onClick={on.find} />
          <ProcessesButton processes={props.processes} />
          <AgentModTabs taskId={task.id} />
          <FilesToggle pane={props.filesPane} variant="ghost" />
          <HeaderLinkPr task={task} />
          <PinToggle task={task} onChanged={onChanged} />
          <ModHeaderActions agent={task.id} />
          {settings()}
        </>
      }
      below={hasMeta(task) ? <TaskMeta task={task} /> : undefined}
    >
      <div className="flex items-center gap-2">
        <TaskTitle task={task} onChanged={onChanged} draft={titleDraft} onDraftChange={onTitleDraft} />
        {pill}
      </div>
    </DetailHeader>
  )
}

/** The header on the agent's tint in the classic layout; Calm's draws on the plain page. */
export function AgentHeader(props: AgentHeaderProps) {
  if (props.calm && (props.panel !== null || props.frame !== null)) {
    return <HeaderRows {...props} />
  }
  return (
    <div className="agent-tint shrink-0">
      <HeaderRows {...props} />
    </div>
  )
}
