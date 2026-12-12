import { Pin } from 'lucide-react'
import { memo } from 'react'
import { Hint } from '@/components/Hint'
import { RuntimeBadge } from '@/components/RuntimeBadge'
import { StatusGlyph } from '@/components/StatusGlyph'
import { UnsandboxedBadge } from '@/components/UnsandboxedBadge'
import { glyphName } from '@/components/glyph-name'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { quietText } from '@/lib/quiet-pr'
import { ageLabel } from '@/lib/time'
import { cn } from '@/lib/utils'
import { ModAgentAccent } from '@/panels/tasks/ModAgentAccent'
import { ModStatusMarker } from '@/panels/tasks/ModStatusMarker'
import { QuietPrMark } from '@/panels/tasks/QuietPrMark'
import { UnseenDot } from '@/panels/tasks/UnseenDot'
import { AGENT_DRAG_TYPE, rowHint, type AgentRow } from '@/panels/tasks/agent-list'
import { useRowArrival } from '@/panels/tasks/start/useRowArrival'
import { statusLightTitle, UNSEEN_HINT } from '@/panels/tasks/status-label'
import { AgentTick } from './AgentTick'
import { CalmArchiveButton, FADES_FOR_ARCHIVE } from './CalmArchiveButton'
import { liveLine, rowReason, stepCount } from './row-meta'
import { CALM_ROW, CALM_SELECTED } from './row-style'

const QUIET = new Set(['complete', 'stopped'])

/** A mod's accent and the glyph share one cell, so a blank accent keeps titles in line. */
const LEAD = 'grid shrink-0 items-start justify-items-center self-stretch *:[grid-area:1/1]'

interface CalmAgentRowProps {
  row: AgentRow
  selected: boolean
  draggable: boolean
  place: 'list' | 'needsYou'
  /** Archive stays on every row, for touch screens and for clearing several agents. */
  archiving: boolean
  onOpen: (taskId: string) => void
}

/** The glyph at the row's start; a mod's marker may draw in its place, and readers keep its name. */
function RowGlyph({ row, place }: Pick<CalmAgentRowProps, 'row' | 'place'>) {
  const { task, status, running } = row
  return (
    <Hint text={statusLightTitle(status, running)}>
      <span role="img" aria-label={glyphName(status)} data-status-light="" className="flex h-5 shrink-0 items-center">
        <ModStatusMarker
          status={status}
          agent={{ id: task.id, color: task.color }}
          place={place}
          fallback={<StatusGlyph state={status} label={null} />}
        />
      </span>
    </Hint>
  )
}

/** The short fact at the end of the first line: the age in Needs you, the steps while running. */
function RowFact({ row, place }: Pick<CalmAgentRowProps, 'row' | 'place'>) {
  const { task, status } = row
  const fact = 'shrink-0 text-meta text-muted-foreground tabular-nums'
  if (place === 'needsYou') {
    return <span className={fact}>{ageLabel(task.updated_at)}</span>
  }
  const steps = status === 'running' ? stepCount(task) : null
  return steps === null ? null : (
    <span data-testid="agent-todo-count" aria-label={steps.label} className={fact}>
      {steps.text}
    </span>
  )
}

/** A row's second line: a Needs you reason, a running agent's live line, or when it continues. */
function ReasonLine({ text }: { text: string | null }) {
  return text === null ? null : (
    <span data-testid="status-line" className="mt-0.5 block truncate text-meta text-muted-foreground">
      {text}
    </span>
  )
}

/** The forgotten PR in the list row's tooltip, since Archive covers its mark under a pointer. */
const quietHint = ({ task }: AgentRow, place: CalmAgentRowProps['place']) =>
  place === 'list' && task.quiet_pr !== null ? quietText(task.quiet_pr) : null

function CalmAgentRowView({ row, selected, draggable, place, archiving, onOpen }: CalmAgentRowProps) {
  const { task, running, status } = row
  const reason = rowReason(task, status, place)
  const live = status === 'running' ? liveLine(task, status) : null
  const unseen = task.unseen ? UNSEEN_HINT : null
  const light = statusLightTitle(status, running)
  const hint = [rowHint(task, task.updated_at), light, unseen, quietHint(row, place), reason ?? live]
  const arrival = useRowArrival(task.id)
  return (
    <div ref={arrival} className="group/row relative" data-task-id={task.id}>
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
          className={cn(
            CALM_ROW,
            selected && (place === 'needsYou' ? 'bg-accent' : CALM_SELECTED),
            archiving && 'pr-12 pointer-coarse:pr-13',
          )}
        >
          <span className={LEAD}>
            <ModAgentAccent
              status={status}
              subagents={running}
              agent={task}
              place={place}
              className="-my-2 -ml-1.5 self-stretch"
            />
            <AgentTick color={task.color} selected={selected} className="top-3" />
            <RowGlyph row={row} place={place} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex h-5 min-w-0 items-center gap-1.5">
              {task.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="Pinned" />}
              <span
                data-row-title=""
                className={cn(
                  'min-w-0 flex-1 truncate text-ui font-medium',
                  QUIET.has(status) && 'text-muted-foreground',
                )}
              >
                {task.title}
              </span>
              <span className={cn('flex shrink-0 items-center gap-1.5', !archiving && FADES_FOR_ARCHIVE)}>
                <UnsandboxedBadge task={task} />
                <RuntimeBadge task={task} />
                {task.unseen && <UnseenDot />}
                {place === 'list' && <QuietPrMark quiet={task.quiet_pr} />}
                <RowFact row={row} place={place} />
              </span>
            </span>
            <ReasonLine text={reason ?? live} />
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
  a.onOpen === b.onOpen

/** One agent: its name, then its reason or live line beneath; Archive on hover or focus. */
export const CalmAgentRow = memo(CalmAgentRowView, same)
