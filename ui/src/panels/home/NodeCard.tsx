import {
  listedStatus,
  type ArchivedTaskEntry,
  type HomeAgentStats,
  type HomeSource,
  type HomeSourceKind,
  type HomeSummary,
  type TaskListEntry,
} from '@seti/shared'
import {
  AlarmClock,
  ArrowUpRight,
  ClipboardList,
  MessageSquareReply,
  Radar,
  Webhook,
  X,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { ChangingText } from '@/components/ChangingText'
import { Hint } from '@/components/Hint'
import { ServiceIcon } from '@/components/service-icon/ServiceIcon'
import { Button } from '@/components/ui/button'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { usd } from '@/lib/money'
import { SECTION_LABEL } from '@/lib/section-label'
import { durationLabel, relativeTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { ArchivedLight, StatusLight } from '@/panels/tasks/StatusPill'
import { shortRepoLabel } from '@/panels/tasks/agent-list'
import { reasonLine } from '@/panels/tasks/status-label'
import { sourceOf, type GraphModel, type GraphNodeSpec } from './graph-model'

export interface CardContext {
  tasks: ReadonlyMap<string, TaskListEntry | ArchivedTaskEntry>
  stats: ReadonlyMap<string, HomeAgentStats>
  summary: HomeSummary | null
  model: GraphModel
}

/** A labelled number in the card's grid. */
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className={SECTION_LABEL}>{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  )
}

function AgentFacts({ stats }: { stats: HomeAgentStats | undefined }) {
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
      <Fact label="Merged 30d" value={String(stats?.merged_30d ?? 0)} />
      <Fact label="Turns 30d" value={String(stats?.turns_30d ?? 0)} />
      <Fact label="Cost 30d" value={usd(stats?.cost_30d_usd ?? 0)} />
      <Fact label="Running" value={durationLabel(stats?.run_ms_30d ?? 0)} />
    </dl>
  )
}

function AgentBody({ task, ctx }: { task: TaskListEntry | ArchivedTaskEntry; ctx: CardContext }) {
  const stats = ctx.stats.get(task.id)
  const archived = 'archive' in task
  const status = archived ? null : listedStatus(task)
  const reason = archived || status === null ? null : reasonLine(task, status)
  const running = archived ? 0 : task.running_subtasks.length
  return (
    <>
      <div className="flex items-center gap-1.5 text-muted-foreground">
        {status === null ? (
          <ArchivedLight color={task.color} />
        ) : (
          <StatusLight status={status} place="home" subagents={running} agent={task} />
        )}
        <span className="truncate">{shortRepoLabel(task)}</span>
      </div>
      <ChangingText text={reason} track={`card:${task.id}`} twoLines className="block text-muted-foreground" />
      <AgentFacts stats={stats} />
      {running > 0 && (
        <p className="text-muted-foreground">
          {String(running)} {running === 1 ? 'subagent' : 'subagents'} running.
        </p>
      )}
    </>
  )
}

/** The titles of the agents at the other end of the node's lines to agents. */
function linkedAgents(node: GraphNodeSpec, ctx: CardContext): string[] {
  const agentAt = (end: string) => (end.startsWith('agent:') ? ctx.tasks.get(end.slice('agent:'.length)) : undefined)
  return ctx.model.edges
    .map((edge) => {
      if (edge.target === node.id) {
        return agentAt(edge.source)
      }
      return edge.source === node.id ? agentAt(edge.target) : undefined
    })
    .flatMap((task) => (task === undefined ? [] : [task.title]))
}

function AgentList({ agents }: { agents: string[] }) {
  if (agents.length === 0) {
    return null
  }
  return (
    <ul className="flex flex-col gap-0.5">
      {agents.slice(0, 5).map((title) => (
        <li key={title} className="truncate">
          {title}
        </li>
      ))}
      {agents.length > 5 && <li className="text-muted-foreground">and {agents.length - 5} more</li>}
    </ul>
  )
}

const agentCount = (count: number) => `${String(count)} ${count === 1 ? 'agent' : 'agents'}`

function HubBody({ node, ctx }: { node: GraphNodeSpec; ctx: CardContext }) {
  const agents = linkedAgents(node, ctx)
  return (
    <>
      <p className="text-muted-foreground">Repo, {agentCount(agents.length)}</p>
      <AgentList agents={agents} />
    </>
  )
}

const SOURCE_KINDS: Record<HomeSourceKind, [label: string, icon: LucideIcon]> = {
  webhook: ['Webhook', Webhook],
  poller: ['Poller', Radar],
  reminder: ['Reminder', AlarmClock],
  thread: ['Thread', MessageSquareReply],
  desk: ['Desk', ClipboardList],
}

const SERVICES: Record<string, string> = { slack: 'Slack', whatsapp: 'WhatsApp', gmail: 'Gmail' }

function sourceType(source: HomeSource): string {
  if (source.title !== null) {
    return source.name
  }
  if (source.kind === 'thread' && source.service !== null) {
    return `${SERVICES[source.service] ?? source.service} thread`
  }
  return SOURCE_KINDS[source.kind][0]
}

/** What a channel, thread or desk is, the agents it wakes, and when and how often it fired. */
function SourceBody({ node, source, ctx }: { node: GraphNodeSpec; source: HomeSource; ctx: CardContext }) {
  const agents = linkedAgents(node, ctx)
  return (
    <>
      <p className="flex items-center gap-1.5 text-muted-foreground">
        <ServiceIcon icon={source.service} fallback={SOURCE_KINDS[source.kind][1]} className="size-3.5" />
        <span className="truncate">
          {sourceType(source)}, wakes {agentCount(agents.length)}
        </span>
      </p>
      <AgentList agents={agents} />
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        <Fact label="Last fired" value={source.last_fired_at === null ? 'Never' : relativeTime(source.last_fired_at)} />
        <Fact label="Last 24h" value={String(source.fired_24h)} />
      </dl>
    </>
  )
}

function RunBody({ node, ctx }: { node: GraphNodeSpec; ctx: CardContext }) {
  const agent = node.taskId === null ? undefined : ctx.tasks.get(node.taskId)
  const what = node.kind === 'subagent' ? 'Subagent' : 'Tool call'
  return (
    <p className="text-muted-foreground">
      {what} running now{agent === undefined ? '' : ` in ${agent.title}`}.
    </p>
  )
}

function body(node: GraphNodeSpec, ctx: CardContext): ReactNode {
  const task = node.taskId === null ? undefined : ctx.tasks.get(node.taskId)
  if (node.kind === 'agent' && task !== undefined) {
    return <AgentBody task={task} ctx={ctx} />
  }
  if (node.kind === 'repo') {
    return <HubBody node={node} ctx={ctx} />
  }
  const source = sourceOf(node, ctx.summary)
  if (source !== undefined) {
    return <SourceBody node={node} source={source} ctx={ctx} />
  }
  return <RunBody node={node} ctx={ctx} />
}

/** The card's heading, cut at two lines; a thread's subject or group name is whole in its tooltip. */
function CardTitle({ title, named, agent }: { title: string; named: boolean; agent: boolean }) {
  const heading = (
    <h3 className={cn('line-clamp-2 min-w-0 flex-1 font-semibold', named ? 'break-words' : !agent && 'break-all')}>
      {title}
    </h3>
  )
  return named ? (
    <Hint text={title} slow>
      {heading}
    </Hint>
  ) : (
    heading
  )
}

/** The small card a hovered or tapped node shows; a tapped one can be closed or open its agent. */
export function NodeCard({
  node,
  ctx,
  onOpen,
  onClose,
}: {
  node: GraphNodeSpec
  ctx: CardContext
  onOpen: (() => void) | null
  onClose: (() => void) | null
}) {
  const task = node.taskId === null ? undefined : ctx.tasks.get(node.taskId)
  const source = sourceOf(node, ctx.summary)
  const named = source?.title ?? null
  const title = node.kind === 'agent' && task !== undefined ? task.title : (named ?? source?.name ?? node.label)
  return (
    <div
      role="dialog"
      aria-label={title}
      className="flex flex-col gap-2 border bg-popover text-popover-foreground shadow-md rounded-xl border-input p-3.5 text-ui"
    >
      <div className="flex items-start gap-2">
        {node.color !== null && node.kind !== 'agent' && (
          <span
            {...agentColorAttr(node.color)}
            aria-hidden
            className="mt-1.5 size-2.5 shrink-0 rounded-full bg-(--agent-stripe)"
          />
        )}
        <CardTitle title={title} named={named !== null} agent={node.kind === 'agent'} />
        {onClose !== null && (
          <Button variant="ghost" size="icon-xs" aria-label="Close" className="-m-1 shrink-0" onClick={onClose}>
            <X />
          </Button>
        )}
      </div>
      {body(node, ctx)}
      {onOpen !== null && (
        <Button size="sm" variant="outline" className="self-start h-8 rounded-lg px-3" onClick={onOpen}>
          <ArrowUpRight />
          Open
        </Button>
      )}
    </div>
  )
}
