import type { SubtaskBrief, TaskListEntry } from '@seti/shared'
import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { PanelButtons } from '@/panels/tasks/PanelButtons'
import type { ActionHandlers, Running } from '@/panels/tasks/agent-actions'
import type { AgentPanel } from '@/panels/tasks/agent-panel'
import { HeaderMenu } from './HeaderMenu'
import { HeaderPrs } from './HeaderPrs'
import { useCrumb } from './header-crumb'
import { HeaderRequests, ToolRule } from './header-parts'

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
 * then its requests, its current PR, Files, Diff and Terminal, More and the cog.
 */
export function CalmAgentHeader({ task, title, subtasks, settings, running, on, panel }: CalmAgentHeaderProps) {
  const crumb = useCrumb(task)
  return (
    <div
      data-testid="agent-header"
      className="flex h-[3.375rem] shrink-0 items-center justify-between gap-3 border-b border-border pr-3.5 pl-[1.375rem] @max-[36rem]/agent:pl-3"
    >
      <div data-slot="crumb" className="group/title flex min-w-0 flex-1 items-center gap-2">
        {crumb !== null && (
          <>
            <span className="max-w-40 shrink-0 truncate text-sm text-muted-foreground @max-[36rem]/agent:hidden">
              {crumb}
            </span>
            <ChevronRight
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground/60 @max-[36rem]/agent:hidden"
            />
          </>
        )}
        {title}
      </div>
      <div
        data-slot="tools"
        className="flex min-w-0 shrink items-center gap-0.5 [&>[data-tool-rule]:first-child]:hidden"
      >
        <HeaderRequests taskId={task.id} pressed={panel.shown === 'requests'} onToggle={on.requests} />
        <HeaderPrs task={task} />
        <ToolRule />
        <PanelButtons panel={panel} />
        <ToolRule />
        <HeaderMenu task={task} subtasks={subtasks} running={running} on={on} />
        {settings}
      </div>
    </div>
  )
}
