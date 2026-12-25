import type { AgentTodo, SubtaskBrief, TaskDisplayStatus, TaskListEntry } from '@seti/shared'
import { GitPullRequest, SquareTerminal } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { ChangingText } from '@/components/ChangingText'
import { useLingering } from '@/components/motion/use-lingering'
import { FallbackMark } from '@/panels/tasks/FallbackMark'
import { PhoneActions } from '@/panels/tasks/PhoneActions'
import { CalmPhoneBack } from '@/panels/tasks/PhoneBack'
import { LinkedPrs } from '@/panels/tasks/PhonePrs'
import type { ActionHandlers, AgentAction, Running } from '@/panels/tasks/agent-actions'
import type { AgentPanel } from '@/panels/tasks/agent-panel'
import { FactDot, PhonePlan } from './HeaderPlan'
import { PhonePrLine } from './HeaderPrs'
import { stateWord, useCrumb } from './header-crumb'
import { HeaderRequests } from './header-parts'
import { liveLine } from './row-meta'

const NEEDS_YOU: ReadonlySet<TaskDisplayStatus> = new Set(['blocked', 'asking'])

interface LineProps {
  task: TaskListEntry
  status: TaskDisplayStatus
  todos: readonly AgentTodo[]
}

const LINE = 'flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground'

/** The line of an agent with a plan: its state, the plan's progress and where it works. */
function PlanLine({ task, status, todos }: LineProps) {
  const crumb = useCrumb(task)
  return (
    <span className={LINE}>
      <span className="shrink-0">{stateWord(status)}</span>
      <PhonePlan todos={todos} agent={status} />
      {crumb !== null && (
        <>
          <FactDot />
          <span className="truncate">{crumb}</span>
        </>
      )}
    </span>
  )
}

/** The line under the name: what needs you, else the current PR, else the plan or what it does. */
function SecondLine({ task, status, todos }: LineProps) {
  const crumb = useCrumb(task)
  const planned = todos.length > 0
  if (!NEEDS_YOU.has(status) && task.pr_urls.length > 0) {
    return planned ? (
      <span className={LINE}>
        <PhonePrLine task={task} />
        <PhonePlan todos={todos} agent={status} />
      </span>
    ) : (
      <PhonePrLine task={task} />
    )
  }
  if (planned) {
    return <PlanLine task={task} status={status} todos={todos} />
  }
  const doing = status === 'running' ? liveLine(task, status) : null
  const words = doing ?? [stateWord(status), crumb].filter((part) => part !== null).join(' \u00b7 ')
  return <ChangingText text={words} track={`phone:${task.id}`} className={LINE} />
}

interface PhoneRowProps {
  /** The agent's planet, just before the name. */
  planet: ReactNode
  back: ReactNode
  /** The name with its marks, over `line`. */
  title: ReactNode
  line: ReactNode
  tools: ReactNode
}

/** The phone header row every view of an open agent shares: Back, a name over a line, tools. */
export function CalmPhoneRow({ planet, back, title, line, tools }: PhoneRowProps) {
  return (
    <div
      data-testid="agent-header"
      data-slot="page-bar"
      className="flex h-14 shrink-0 items-center gap-0.5 border-b border-border pr-1.5 pl-1 typing:hidden"
    >
      {back}
      <div data-slot="crumb" className="flex min-w-0 flex-1 flex-col justify-center px-1">
        <div className="flex min-w-0 items-center gap-1.5 [&>h2]:text-subheading">
          {planet}
          {title}
        </div>
        {line}
      </div>
      <div data-slot="tools" className="flex shrink-0 items-center gap-0.5">
        {tools}
      </div>
    </div>
  )
}

interface CalmPhoneHeaderProps extends LineProps {
  planet: ReactNode
  title: ReactNode
  subtasks: readonly SubtaskBrief[]
  settings: ReactNode
  running: Running
  on: ActionHandlers
  panel: AgentPanel
}

/** The phone's agent header: Back with the needs-you count, the name over one line, tools; the
 * panel opens from More, so the name keeps the width. */
export function CalmPhoneHeader({
  task,
  planet,
  title,
  subtasks,
  settings,
  running,
  on,
  panel,
  ...line
}: CalmPhoneHeaderProps) {
  const [prsOpen, setPrsOpen] = useState(false)
  const prsShown = useLingering(prsOpen)
  const linked = task.pr_urls.length
  const prs: AgentAction = {
    label: 'Pull requests',
    icon: GitPullRequest,
    onSelect: () => {
      setPrsOpen(true)
    },
  }
  if (linked > 0) {
    prs.detail = String(linked)
  }
  const terminal: AgentAction = {
    label: 'Terminal',
    icon: SquareTerminal,
    onSelect: () => {
      panel.select('terminal')
    },
  }
  return (
    <>
      <CalmPhoneRow
        planet={planet}
        back={<CalmPhoneBack />}
        title={
          <>
            {title}
            <FallbackMark fallback={task.model_fallback} />
          </>
        }
        line={<SecondLine task={task} {...line} />}
        tools={
          <>
            <HeaderRequests
              taskId={task.id}
              status={line.status}
              pressed={panel.shown === 'requests'}
              onToggle={on.requests}
            />
            {settings}
            <PhoneActions task={task} subtasks={subtasks} running={running} on={on} lead={[terminal]} extra={[prs]} />
          </>
        }
      />
      {prsShown && (
        <LinkedPrs
          task={task}
          open={prsOpen}
          onClose={() => {
            setPrsOpen(false)
          }}
        />
      )}
    </>
  )
}
