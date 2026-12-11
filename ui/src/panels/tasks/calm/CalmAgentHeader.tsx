import type { AgentColor, SubtaskBrief, TaskListEntry } from '@seti/shared'
import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { PanelButtons } from '@/panels/tasks/PanelButtons'
import type { ActionHandlers, Running } from '@/panels/tasks/agent-actions'
import type { AgentPanel } from '@/panels/tasks/agent-panel'
import { AgentTick } from './AgentTick'
import { HeaderMenu } from './HeaderMenu'
import { HeaderPrs } from './HeaderPrs'
import { useCrumb } from './header-crumb'
import { HeaderRequests, ToolRule } from './header-parts'

/** One step of the crumb before a name: where the agent works, or a parent to go back to. */
export function Crumb({ children }: { children: ReactNode }) {
  return (
    <>
      <span className="max-w-40 shrink-0 truncate text-sm text-muted-foreground @max-[36rem]/agent:hidden">
        {children}
      </span>
      <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground/60 @max-[36rem]/agent:hidden" />
    </>
  )
}

interface HeaderRowProps {
  /** The agent's colour, a tick at the row's start as on its row in the list. */
  color: AgentColor | null
  /** The crumbs before the name, each a `Crumb`. */
  crumbs: ReactNode
  /** The name with its state mark after it. */
  title: ReactNode
  tools: ReactNode
}

/** The Calm header row every view of an open agent shares: crumbs and name, then its tools. */
export function CalmHeaderRow({ color, crumbs, title, tools }: HeaderRowProps) {
  return (
    <div
      data-testid="agent-header"
      className="relative flex h-[3.375rem] shrink-0 items-center justify-between gap-3 border-b border-border pr-3.5 pl-[1.375rem] @max-[36rem]/agent:pl-3"
    >
      <AgentTick color={color} selected className="top-1/2 left-2 -translate-y-1/2 @max-[36rem]/agent:left-1" />
      <div data-slot="crumb" className="group/title flex min-w-0 flex-1 items-center gap-2">
        {crumbs}
        {title}
      </div>
      <div
        data-slot="tools"
        className="flex min-w-0 shrink items-center gap-0.5 [&>[data-tool-rule]:first-child]:hidden"
      >
        {tools}
      </div>
    </div>
  )
}

interface CalmAgentHeaderProps {
  task: TaskListEntry
  /** The agent's name, renamed in place, with the state mark and its badges after it. */
  title: ReactNode
  subtasks: readonly SubtaskBrief[]
  settings: ReactNode
  running: Running
  on: ActionHandlers
  panel: AgentPanel
}

/**
 * The open agent's header in the Calm layout, one row: the crumb, the name and the state mark;
 * then its requests, its current PR, Files and Terminal, More and the cog.
 */
export function CalmAgentHeader({ task, title, subtasks, settings, running, on, panel }: CalmAgentHeaderProps) {
  const crumb = useCrumb(task)
  return (
    <CalmHeaderRow
      color={task.color}
      crumbs={crumb === null ? null : <Crumb>{crumb}</Crumb>}
      title={title}
      tools={
        <>
          <HeaderRequests taskId={task.id} pressed={panel.shown === 'requests'} onToggle={on.requests} />
          <HeaderPrs task={task} />
          <ToolRule />
          <PanelButtons panel={panel} />
          <ToolRule />
          <HeaderMenu task={task} subtasks={subtasks} running={running} on={on} />
          {settings}
        </>
      }
    />
  )
}
