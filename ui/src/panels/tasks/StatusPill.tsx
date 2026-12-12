import type { ModAgentPlace } from '@seti/mod-api'
import type { AgentColor, SubtaskStatus, TaskDisplayStatus, TodoStatus } from '@seti/shared'
import { Archive, Hand, MessageCircleQuestion } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import { useCalmLayout } from '@/components/theme/layout'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { SUBTASK_LABEL, type SubagentMark } from '@/lib/subtasks'
import { cn } from '@/lib/utils'
import { ModStatusMarker } from './ModStatusMarker'
import { stateWord } from './calm/header-crumb'
import { GLYPH_COLOUR, statusLabel, statusLightTitle, subagentsHint, WAIT_LABELS, type WaitKind } from './status-label'

const STATUS_STYLE: Record<TaskDisplayStatus, { variant: BadgeVariant; strong?: boolean }> = {
  running: { variant: 'running', strong: true },
  idle: { variant: 'success' },
  complete: { variant: 'success', strong: true },
  error: { variant: 'destructive' },
  stopped: { variant: 'muted' },
  interrupted: { variant: 'warning' },
  asking: { variant: 'warning' },
  blocked: { variant: 'warning', strong: true },
  waiting: { variant: 'muted' },
}

/** A task's status; running subagents, which keep it running, show in the tooltip. */
const TITLES: Partial<Record<TaskDisplayStatus, string>> = {
  asking: 'Its turn ended with a question for you',
  blocked: 'It cannot go on until you answer it',
  waiting: 'A usage limit stopped its turn; Seti continues it when the limit resets',
}

/** What a waiting agent's pill says on hover, by what it waits for. */
const WAIT_TITLES: Readonly<Record<WaitKind, string>> = {
  limit: 'A usage limit stopped its turn; Seti continues it when the limit resets',
  disk: "Free disk space is under Seti's floor; Seti continues it once space is back",
  memory: "Available memory is under Seti's floor; Seti continues it once memory is back",
}

/** The Calm layout's state mark: the glyph and the state in plain words, no pill. */
function CalmStatusMark({
  status,
  hint,
  label,
}: {
  status: TaskDisplayStatus
  hint: string | undefined
  label: string
}) {
  return (
    <Hint text={hint}>
      <span
        data-status-mark={status}
        className="inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground"
      >
        <StatusGlyph state={status} size="header" label={null} />
        <span className="dense:sr-only">{label.charAt(0).toUpperCase() + label.slice(1)}</span>
      </span>
    </Hint>
  )
}

interface StatusPillProps {
  status: TaskDisplayStatus
  subagents?: number
  /** What a waiting agent waits for, where the agent is known. */
  wait?: WaitKind
}

export function StatusPill({ status, subagents = 0, wait = 'limit' }: StatusPillProps) {
  const [calm] = useCalmLayout()
  const waiting = status === 'waiting'
  const hint = waiting ? WAIT_TITLES[wait] : (TITLES[status] ?? subagentsHint(subagents))
  if (calm) {
    return <CalmStatusMark status={status} hint={hint} label={waiting ? WAIT_LABELS[wait] : stateWord(status)} />
  }
  return (
    <Hint text={hint}>
      <Badge {...STATUS_STYLE[status]} className={cn(status === 'running' && 'animate-pulse')}>
        {status === 'asking' && <MessageCircleQuestion aria-hidden />}
        {status === 'blocked' && <Hand aria-hidden />}
        {waiting ? WAIT_LABELS[wait] : statusLabel(status)}
      </Badge>
    </Hint>
  )
}

export function ArchivedPill() {
  const [calm] = useCalmLayout()
  if (calm) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
        <StatusGlyph state="archived" size="header" label={null} />
        archived
      </span>
    )
  }
  return <Badge variant="outline">archived</Badge>
}

const OUTLINE = { x: 0.75, y: 0.75, width: 8.5, height: 8.5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 }

/** A shape per status, so the status never rests on colour alone. */
function Glyph({ status }: { status: TaskDisplayStatus }) {
  switch (status) {
    case 'running':
      return <circle cx={5} cy={5} r={4.25} fill="currentColor" className="motion-safe:animate-pulse" />
    case 'idle':
      return <rect {...OUTLINE} />
    case 'complete':
      return <rect width={10} height={10} fill="currentColor" />
    case 'error':
      return (
        <>
          <rect width={10} height={10} fill="currentColor" />
          <rect x={4.25} y={1.75} width={1.5} height={4.25} className="fill-background" />
          <rect x={4.25} y={7} width={1.5} height={1.5} className="fill-background" />
        </>
      )
    case 'interrupted':
      return (
        <>
          <rect {...OUTLINE} />
          <path d="M10 0V10H0Z" fill="currentColor" />
        </>
      )
    case 'stopped':
      return (
        <>
          <rect {...OUTLINE} />
          <rect x={3.25} y={3.25} width={3.5} height={3.5} fill="currentColor" />
        </>
      )
    case 'asking':
      return <path d="M0 0H10V7.5H5L2 10V7.5H0Z" fill="currentColor" />
    case 'blocked':
      return <path d="M5 0L10 5L5 10L0 5Z" fill="currentColor" />
    case 'waiting':
      return (
        <>
          <rect {...OUTLINE} />
          <rect x={3} y={3} width={1.4} height={4} fill="currentColor" />
          <rect x={5.6} y={3} width={1.4} height={4} fill="currentColor" />
        </>
      )
  }
}

const LIGHT_SLOT = 'flex size-3 shrink-0 items-center justify-center'

interface StatusLightProps {
  status: TaskDisplayStatus
  /** Where the light sits, so a mod's marker can choose to draw there. */
  place: ModAgentPlace
  subagents?: number
  /** The agent the light stands for, so a mod's marker can draw it as that agent. */
  agent?: { id: string; color: AgentColor | null }
  className?: string | undefined
}

/** The status as a small glyph for one-line list rows, named by its label and tooltip. */
export function StatusLight({ status, place, subagents = 0, agent, className }: StatusLightProps) {
  const [calm] = useCalmLayout()
  const glyph = calm ? (
    <StatusGlyph state={status} label={null} />
  ) : (
    <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden>
      <Glyph status={status} />
    </svg>
  )
  return (
    <Hint text={statusLightTitle(status, subagents)}>
      <span
        role="img"
        aria-label={statusLabel(status)}
        data-status-light=""
        className={cn(LIGHT_SLOT, calm ? 'size-4' : GLYPH_COLOUR[status], className)}
      >
        <ModStatusMarker
          status={status}
          agent={agent === undefined ? null : { id: agent.id, color: agent.color }}
          place={place}
          fallback={glyph}
        />
      </span>
    </Hint>
  )
}

export function ArchivedLight() {
  const [calm] = useCalmLayout()
  if (calm) {
    return (
      <Hint text="archived">
        <span className={LIGHT_SLOT}>
          <StatusGlyph state="archived" />
        </span>
      </Hint>
    )
  }
  return (
    <Hint text="archived">
      <span role="img" aria-label="archived" className={cn(LIGHT_SLOT, 'text-muted-foreground')}>
        <Archive className="size-3" aria-hidden />
      </span>
    </Hint>
  )
}

/** An item in progress takes the agent's own state, so a stalled or waiting item shows as such. */
const inProgressGlyph = (agent: TaskDisplayStatus): TaskDisplayStatus => (agent === 'complete' ? 'idle' : agent)

/** Why an item in progress is not moving, by the agent's status. */
const STALLED: Record<TaskDisplayStatus, string> = {
  running: '',
  idle: 'the agent is idle',
  complete: 'the agent is idle',
  error: "the agent's turn failed",
  stopped: 'the agent was stopped',
  interrupted: 'the agent was cut off',
  asking: 'the agent asks you',
  blocked: 'the agent waits on you',
  waiting: 'the agent waits for its usage limit',
}

function todoLightLabel(status: TodoStatus, agent: TaskDisplayStatus): string {
  if (status !== 'in_progress') {
    return status
  }
  return agent === 'running' ? 'in progress' : `in progress; ${STALLED[agent]}`
}

/** A todo item's status: the agent's shapes for done and in progress, a quiet dot for pending. */
export function TodoLight({ status, agent }: { status: TodoStatus; agent: TaskDisplayStatus }) {
  const label = todoLightLabel(status, agent)
  const glyph = status === 'completed' ? 'complete' : inProgressGlyph(agent)
  return (
    <Hint text={label}>
      <span
        role="img"
        aria-label={label}
        className={cn(LIGHT_SLOT, status === 'pending' ? 'text-muted-foreground/70' : GLYPH_COLOUR[glyph])}
      >
        <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden>
          {status === 'pending' ? <circle cx={5} cy={5} r={2} fill="currentColor" /> : <Glyph status={glyph} />}
        </svg>
      </span>
    </Hint>
  )
}

const SUBTASK_VARIANT: Record<SubtaskStatus, BadgeVariant> = {
  running: 'running',
  completed: 'success',
  failed: 'destructive',
  stopped: 'muted',
  unknown: 'outline',
}

const UNKNOWN_TITLE = 'The transcript ends before this subagent reported how it ended.'

export function SubtaskPill({ status }: { status: SubtaskStatus }) {
  return (
    <Hint text={status === 'unknown' ? UNKNOWN_TITLE : undefined}>
      <Badge
        variant={SUBTASK_VARIANT[status]}
        strong={status === 'running'}
        className={cn(status === 'running' && 'animate-pulse')}
      >
        {SUBTASK_LABEL[status]}
      </Badge>
    </Hint>
  )
}

const SUBTASK_GLYPH: Record<Exclude<SubagentMark, 'unknown'>, TaskDisplayStatus> = {
  running: 'running',
  completed: 'complete',
  failed: 'error',
  stopped: 'stopped',
  asking: 'asking',
  blocked: 'blocked',
}

/** A subagent's status as the same shapes agents use; one that never reported is a dashed square. */
export function SubtaskLight({ status }: { status: SubagentMark }) {
  const colour = status === 'unknown' ? 'text-muted-foreground' : GLYPH_COLOUR[SUBTASK_GLYPH[status]]
  return (
    <Hint text={status === 'unknown' ? UNKNOWN_TITLE : SUBTASK_LABEL[status]}>
      <span role="img" aria-label={SUBTASK_LABEL[status]} className={cn(LIGHT_SLOT, colour)}>
        <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden>
          {status === 'unknown' ? (
            <rect {...OUTLINE} strokeDasharray="2 1.5" />
          ) : (
            <Glyph status={SUBTASK_GLYPH[status]} />
          )}
        </svg>
      </span>
    </Hint>
  )
}
