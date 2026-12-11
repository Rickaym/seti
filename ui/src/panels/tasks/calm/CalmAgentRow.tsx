import type { PullRequest } from '@seti/shared'
import { Pin } from 'lucide-react'
import { memo } from 'react'
import { Hint } from '@/components/Hint'
import { RuntimeBadge } from '@/components/RuntimeBadge'
import { StatusGlyph } from '@/components/StatusGlyph'
import { UnsandboxedBadge } from '@/components/UnsandboxedBadge'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { ageLabel } from '@/lib/time'
import { cn } from '@/lib/utils'
import { ModAgentAccent } from '@/panels/tasks/ModAgentAccent'
import { ModStatusMarker } from '@/panels/tasks/ModStatusMarker'
import { UnseenDot } from '@/panels/tasks/UnseenDot'
import { AGENT_DRAG_TYPE, rowHint, type AgentRow } from '@/panels/tasks/agent-list'
import { reasonLine, statusLightTitle } from '@/panels/tasks/status-label'
import { CalmArchiveButton, FADES_FOR_ARCHIVE } from './CalmArchiveButton'
import { liveLine, prMeta, rowPrUrl, stepCount } from './row-meta'
import { CALM_ROW } from './row-style'

const QUIET = new Set(['complete', 'stopped'])

interface CalmAgentRowProps {
  row: AgentRow
  selected: boolean
  draggable: boolean
  place: 'list' | 'needsYou'
  /** Archive stays on every row, for touch screens and for clearing several agents. */
  archiving: boolean
  /** The open PR the row speaks for, once its status arrived. */
  pr: PullRequest | undefined
  onOpen: (taskId: string) => void
}

/** The glyph at the row's start; a mod's marker may draw in its place. */
function RowGlyph({ row, place }: Pick<CalmAgentRowProps, 'row' | 'place'>) {
  const { task, status, running } = row
  return (
    <Hint text={statusLightTitle(status, running)}>
      <span data-status-light="" className="flex h-5 shrink-0 items-center">
        <ModStatusMarker
          status={status}
          agent={{ id: task.id, color: task.color }}
          place={place}
          fallback={<StatusGlyph state={status} />}
        />
      </span>
    </Hint>
  )
}

/** The short fact at the end of the first line: the age, the steps or the PR. */
function RowFact({ row, place, pr }: Pick<CalmAgentRowProps, 'row' | 'place' | 'pr'>) {
  const { task, status } = row
  const fact = 'shrink-0 text-xs text-muted-foreground tabular-nums'
  if (place === 'needsYou') {
    return <span className={fact}>{ageLabel(task.updated_at)}</span>
  }
  if (status === 'running') {
    const steps = stepCount(task)
    return steps === null ? null : (
      <span data-testid="agent-todo-count" aria-label={steps.label} className={fact}>
        {steps.text}
      </span>
    )
  }
  const url = rowPrUrl(task)
  const meta = url === null ? null : prMeta(url, task.pr_states.by_url[url], pr)
  if (meta === null) {
    return null
  }
  return (
    <span data-row-pr="" aria-label={meta.label} className={cn(fact, 'flex items-center gap-1')}>
      #{meta.number}
      {meta.state !== '' && <span className={cn(meta.failing && 'text-destructive')}>{meta.state}</span>}
    </span>
  )
}

/** The second line a Needs you row carries: why the agent cannot go on, in plain text. */
function ReasonLine({ text }: { text: string | null }) {
  return text === null ? null : (
    <span data-testid="status-line" className="block truncate text-xs text-muted-foreground">
      {text}
    </span>
  )
}

function CalmAgentRowView({ row, selected, draggable, place, archiving, pr, onOpen }: CalmAgentRowProps) {
  const { task, running, status } = row
  const reason = place === 'needsYou' ? reasonLine(task, status) : null
  const live = status === 'running' ? liveLine(task, status) : null
  const hint = [rowHint(task, task.updated_at), statusLightTitle(status, running), reason ?? live]
  return (
    <div className="group/row relative" data-task-id={task.id}>
      <Hint slow text={hint.filter((line) => line !== null).join('\n')}>
        <button
          type="button"
          data-row-nav=""
          {...agentColorAttr(task.color)}
          draggable={draggable}
          onDragStart={(event) => {
            event.dataTransfer.setData(AGENT_DRAG_TYPE, task.id)
            event.dataTransfer.setData('text/plain', task.title)
          }}
          onClick={() => {
            onOpen(task.id)
          }}
          aria-current={selected ? 'true' : undefined}
          className={cn(CALM_ROW, selected && (task.color === null ? 'bg-accent' : 'agent-tint'), archiving && 'pr-12')}
        >
          <ModAgentAccent
            status={status}
            subagents={running}
            agent={task}
            place={place}
            className="-my-1.5 -ml-1.5 self-stretch"
          />
          <RowGlyph row={row} place={place} />
          <span className="min-w-0 flex-1">
            <span className="flex h-5 min-w-0 items-center gap-1.5">
              {task.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="Pinned" />}
              <span
                className={cn(
                  'min-w-0 truncate text-sm font-medium',
                  live === null ? 'flex-1' : 'shrink-[100]',
                  QUIET.has(status) && 'text-muted-foreground',
                )}
              >
                {task.title}
              </span>
              {live !== null && (
                <span
                  data-testid="status-line"
                  className="min-w-0 flex-[1_1_10ch] truncate text-xs text-muted-foreground"
                >
                  {live}
                </span>
              )}
              <UnsandboxedBadge task={task} />
              <RuntimeBadge task={task} />
              {task.unseen && <UnseenDot />}
              <span className={cn('flex shrink-0 items-center', !archiving && FADES_FOR_ARCHIVE)}>
                <RowFact row={row} place={place} pr={pr} />
              </span>
            </span>
            {place === 'needsYou' && <ReasonLine text={reason} />}
          </span>
        </button>
      </Hint>
      <CalmArchiveButton row={row} pinned={archiving} />
    </div>
  )
}

const same = (a: CalmAgentRowProps, b: CalmAgentRowProps) =>
  a.row.task === b.row.task &&
  a.row.status === b.row.status &&
  a.row.running === b.row.running &&
  a.selected === b.selected &&
  a.draggable === b.draggable &&
  a.place === b.place &&
  a.archiving === b.archiving &&
  a.pr === b.pr &&
  a.onOpen === b.onOpen

/** One agent on one line, or two in Needs you with its reason; Archive on hover or focus. */
export const CalmAgentRow = memo(CalmAgentRowView, same)
