import type { ModAgentPlace } from '@seti/mod-api'
import type { AgentColor, TaskDisplayStatus, TodoStatus } from '@seti/shared'
import { Hint } from '@/components/Hint'
import { Planet } from '@/components/Planet'
import { StatusGlyph } from '@/components/StatusGlyph'
import { SUBTASK_LABEL, type SubagentMark } from '@/lib/subtasks'
import { cn } from '@/lib/utils'
import { ModStatusMarker } from './ModStatusMarker'
import { stateWord } from './calm/header-crumb'
import { statusLabel, statusLightTitle, subagentsHint, WAIT_LABELS, type WaitKind } from './status-label'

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

/** The state mark: the state in plain words beside the planet, no pill. */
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
  const waiting = status === 'waiting'
  const hint = waiting ? WAIT_TITLES[wait] : (TITLES[status] ?? subagentsHint(subagents))
  return <CalmStatusMark status={status} hint={hint} label={waiting ? WAIT_LABELS[wait] : stateWord(status)} />
}

export function ArchivedPill() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
      archived
    </span>
  )
}

const LIGHT_SLOT = 'flex size-3 shrink-0 items-center justify-center'
const PLANET_SLOT: Readonly<Record<'row' | 'header', string>> = { row: 'size-4', header: 'size-5' }

interface StatusLightProps {
  status: TaskDisplayStatus
  /** Where the light sits, so a mod's marker can choose to draw there. */
  place: ModAgentPlace
  subagents?: number
  /** The agent the light stands for, so a mod's marker can draw it as that agent. */
  agent?: { id: string; color: AgentColor | null }
  /** A row's planet, or the larger one beside the name in the agent's header. */
  size?: 'row' | 'header'
  className?: string | undefined
}

/** The agent's planet, in its colour and state, named by its label and tooltip. */
export function StatusLight({ status, place, subagents = 0, agent, size = 'row', className }: StatusLightProps) {
  return (
    <Hint text={statusLightTitle(status, subagents)}>
      <span
        role="img"
        aria-label={statusLabel(status)}
        data-status-light=""
        className={cn(LIGHT_SLOT, PLANET_SLOT[size], className)}
      >
        <ModStatusMarker
          status={status}
          agent={agent === undefined ? null : { id: agent.id, color: agent.color }}
          place={place}
          fallback={<Planet state={status} color={agent?.color ?? null} size={size} label={null} />}
        />
      </span>
    </Hint>
  )
}

/** An archived agent's planet, faded, in its colour. */
export function ArchivedLight({ color, size = 'row' }: { color: AgentColor | null; size?: 'row' | 'header' }) {
  return (
    <Hint text="archived">
      <span className={cn(LIGHT_SLOT, PLANET_SLOT[size])}>
        <Planet state="archived" color={color} size={size} />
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
      <span role="img" aria-label={label} className={cn(LIGHT_SLOT, 'text-muted-foreground/70')}>
        {status === 'pending' ? (
          <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden>
            <circle cx={5} cy={5} r={2} fill="currentColor" />
          </svg>
        ) : (
          <StatusGlyph state={glyph} size="count" label={null} />
        )}
      </span>
    </Hint>
  )
}

const UNKNOWN_TITLE = 'The transcript ends before this subagent reported how it ended.'

const SUBTASK_GLYPH: Record<Exclude<SubagentMark, 'unknown'>, TaskDisplayStatus> = {
  running: 'running',
  completed: 'complete',
  failed: 'error',
  stopped: 'stopped',
  asking: 'asking',
  blocked: 'blocked',
}

/** A subagent's status as the shapes agents use; one that never reported is a faint outline. */
export function SubtaskLight({ status }: { status: SubagentMark }) {
  const unknown = status === 'unknown'
  return (
    <Hint text={unknown ? UNKNOWN_TITLE : SUBTASK_LABEL[status]}>
      <span role="img" aria-label={SUBTASK_LABEL[status]} className={cn(LIGHT_SLOT, unknown && 'opacity-60')}>
        <StatusGlyph state={unknown ? 'idle' : SUBTASK_GLYPH[status]} size="count" label={null} />
      </span>
    </Hint>
  )
}
