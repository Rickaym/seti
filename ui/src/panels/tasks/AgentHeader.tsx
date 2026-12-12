import type { AgentTodo, SubtaskBrief, TaskDisplayStatus, TaskListEntry } from '@seti/shared'
import type { ReactNode } from 'react'
import { TaskTitle } from '@/panels/tasks/TaskTitle'
import type { ActionHandlers, Running } from '@/panels/tasks/agent-actions'
import type { AgentFrame } from '@/panels/tasks/agent-frame'
import type { AgentPanel } from '@/panels/tasks/agent-panel'
import { CalmAgentHeader, CalmFrameHeader } from '@/panels/tasks/calm/CalmAgentHeader'
import { CalmPhoneHeader } from '@/panels/tasks/calm/CalmPhoneHeader'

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
  /** The agent's planet, its colour and state, beside its name. */
  planet: ReactNode
  subtasks: readonly SubtaskBrief[]
  /** The title as it is being renamed, or null. */
  titleDraft: string | null
  onTitleDraft: (draft: string | null) => void
  settings: (compact?: boolean) => ReactNode
  running: Running
  on: ActionHandlers
  /** The right panel, which only an agent outside a frame has. */
  panel: AgentPanel | null
  /** The agent's plan, whose progress the Calm phone header shows beside the state. */
  todos: readonly AgentTodo[]
}

/** The header in a frame: one row at compact density. */
function FrameHeader(props: AgentHeaderProps) {
  const { task, onChanged, pill, subtasks, titleDraft, onTitleDraft, settings, running, on } = props
  return (
    <CalmFrameHeader
      task={task}
      planet={props.planet}
      title={
        <TaskTitle task={task} onChanged={onChanged} draft={titleDraft} onDraftChange={onTitleDraft} trailing={pill} />
      }
      subtasks={subtasks}
      settings={settings(true)}
      running={running}
      on={on}
    />
  )
}

/** The agent's header: compact in a frame, the phone's own, else one row beside the panel. */
export function AgentHeader(props: AgentHeaderProps) {
  const { task, onChanged, frame, panel, pill, subtasks, titleDraft, onTitleDraft, settings, running, on } = props
  if (frame !== null || panel === null) {
    return <FrameHeader {...props} />
  }
  if (props.narrow) {
    return (
      <CalmPhoneHeader
        task={task}
        planet={props.planet}
        title={<TaskTitle task={task} onChanged={onChanged} draft={titleDraft} onDraftChange={onTitleDraft} compact />}
        status={props.status}
        todos={props.todos}
        subtasks={subtasks}
        settings={settings()}
        running={running}
        on={on}
        panel={panel}
      />
    )
  }
  return (
    <CalmAgentHeader
      task={task}
      planet={props.planet}
      title={
        <TaskTitle task={task} onChanged={onChanged} draft={titleDraft} onDraftChange={onTitleDraft} trailing={pill} />
      }
      subtasks={subtasks}
      settings={settings()}
      running={running}
      on={on}
      panel={panel}
    />
  )
}
