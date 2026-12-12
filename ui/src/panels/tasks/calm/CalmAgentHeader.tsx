import type { SubtaskBrief, TaskListEntry } from '@seti/shared'
import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { PanelButtons } from '@/panels/tasks/PanelButtons'
import type { ActionHandlers, Running } from '@/panels/tasks/agent-actions'
import { useAgentFrame } from '@/panels/tasks/agent-frame'
import type { AgentPanel } from '@/panels/tasks/agent-panel'
import { HeaderMenu } from './HeaderMenu'
import { HeaderPrs } from './HeaderPrs'
import { useCrumb } from './header-crumb'

/** One step of the crumb before a name: where the agent works, or a parent to go back to. */
export function Crumb({ children }: { children: ReactNode }) {
  const fold = useAgentFrame() === null && '@max-[36rem]/agent:hidden'
  return (
    <>
      <span className={cn('max-w-40 shrink-0 truncate text-ui text-muted-foreground dense:max-w-28', fold)}>
        {children}
      </span>
      <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 text-muted-foreground/60', fold)} />
    </>
  )
}

interface HeaderRowProps {
  /** The agent's planet, beside its name as on its row in the list. */
  planet: ReactNode
  /** The crumbs before the name, each a `Crumb`. */
  crumbs: ReactNode
  /** The name with its state mark after it. */
  title: ReactNode
  tools: ReactNode
}

/**
 * The Calm header row every view of an open agent shares: crumbs and name, then its tools. In a
 * frame it is compact and drags the frame.
 */
export function CalmHeaderRow({ planet, crumbs, title, tools }: HeaderRowProps) {
  const draggable = useAgentFrame()?.draggable === true
  return (
    <div
      data-testid="agent-header"
      data-panel-handle={draggable ? '' : undefined}
      className={cn(
        'relative flex h-[3.375rem] shrink-0 items-center justify-between gap-3 border-b border-border pr-3.5 pl-5 @max-[36rem]/agent:pl-3',
        'dense:h-10 dense:gap-2 dense:pr-1.5 dense:pl-3',
        draggable && 'cursor-grab',
      )}
    >
      <div data-slot="crumb" className="group/title flex min-w-0 flex-1 items-center gap-2">
        {crumbs}
        {planet}
        {title}
      </div>
      <div data-slot="tools" className="flex min-w-0 shrink items-center gap-1">
        {tools}
      </div>
    </div>
  )
}

interface CalmAgentHeaderProps {
  task: TaskListEntry
  /** The agent's planet before its name. */
  planet: ReactNode
  /** The agent's name, renamed in place, with the state mark and its badges after it. */
  title: ReactNode
  subtasks: readonly SubtaskBrief[]
  settings: ReactNode
  running: Running
  on: ActionHandlers
  panel: AgentPanel
}

/**
 * The agent's header in a frame such as a grid tile, the same row at compact density: its colour
 * and name with the state mark, its current PR, then More with every other action, the frame's
 * own and Settings, which opens at the row's end.
 */
export function CalmFrameHeader(props: Omit<CalmAgentHeaderProps, 'panel'>) {
  const { task, planet, title, subtasks, settings, running, on } = props
  const frame = useAgentFrame()
  return (
    <CalmHeaderRow
      planet={planet}
      crumbs={null}
      title={title}
      tools={
        <>
          <HeaderPrs task={task} />
          <HeaderMenu task={task} subtasks={subtasks} running={running} on={on} frame={frame} />
          {settings}
        </>
      }
    />
  )
}

/**
 * The open agent's header in the Calm layout, one row: the crumb, the name and its state phrase;
 * then its current PR, Files, Diff and Terminal, More and the cog.
 */
export function CalmAgentHeader({ task, planet, title, subtasks, settings, running, on, panel }: CalmAgentHeaderProps) {
  const crumb = useCrumb(task)
  return (
    <CalmHeaderRow
      planet={planet}
      crumbs={crumb === null ? null : <Crumb>{crumb}</Crumb>}
      title={title}
      tools={
        <>
          <HeaderPrs task={task} />
          <PanelButtons panel={panel} />
          <HeaderMenu task={task} subtasks={subtasks} running={running} on={on} />
          {settings}
        </>
      }
    />
  )
}
