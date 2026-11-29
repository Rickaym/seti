import { todoProgress, type AgentTodo } from '@seti/shared'
import { Archive, CornerDownRight, Pin } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { RuntimeBadge } from '@/components/RuntimeBadge'
import { UnsandboxedBadge } from '@/components/UnsandboxedBadge'
import { Button } from '@/components/ui/button'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { cn } from '@/lib/utils'
import { ModAgentAccent } from '@/panels/tasks/ModAgentAccent'
import { StatusLine } from '@/panels/tasks/StatusLine'
import { StatusLight } from '@/panels/tasks/StatusPill'
import { UnseenDot } from '@/panels/tasks/UnseenDot'
import { AGENT_DRAG_TYPE, ROW, rowHint, type AgentRow } from '@/panels/tasks/agent-list'
import { reasonLine } from '@/panels/tasks/status-label'
import { archiveWithUndo } from '@/panels/tasks/useArchive'
import { useArchiveSwap, type ArchiveSwap } from '@/panels/tasks/useArchiveSwap'

/** A mod's accent: inside the row near its left edge, over the padding so rows keep their height. */
const ACCENT = '-my-2 -ml-1.5 items-center'

/** A row with no mark at its end opens a slot for Archive while the pointer or focus is there. */
const SLOT_ON_ROW = 'hidden group-hover/row:block [@media(hover:hover)]:group-has-focus-visible/row:block'

/** The mark Archive stands in for fades while Archive shows, and stays for screen readers. */
const SWAPPED = 'group-hover/row:opacity-0 [@media(hover:hover)]:group-has-focus-visible/row:opacity-0'

/** A trailing mark's own box, which collapses when the mark draws nothing. */
const MARK = 'flex shrink-0 items-center empty:hidden'

/** Archive over a narrow mark still takes a pointer across a comfortable width. */
const WIDE_HIT = 'after:absolute after:inset-y-0 after:left-1/2 after:w-6 after:-translate-x-1/2'

/** Archive where a pointer hovers: unseen but in the tab order until the row has it or focus. */
const ON_ROW =
  'pointer-events-none hidden opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 group-has-focus-visible/row:opacity-100 [@media(hover:hover)]:flex'

const BUSY_HINT = 'Stop the agent to archive it'

interface AgentListRowProps {
  row: AgentRow
  selected: boolean
  /** A layout that takes agents shows, so the row drags onto it. */
  draggable: boolean
  place: 'list' | 'needsYou'
  /** Archive stays on every row, for touch screens and for clearing several agents. */
  archiving: boolean
  onOpen: (taskId: string) => void
}

/** How far the agent is through its todo list, shown only while items remain. */
function TodoCount({ todos }: { todos: readonly AgentTodo[] }) {
  const { done, total } = todoProgress(todos)
  if (total === 0 || done === total) {
    return null
  }
  const counts = `${String(done)}/${String(total)}`
  return (
    <span
      data-testid="agent-todo-count"
      aria-label={`${counts} todos done`}
      className="shrink-0 text-2xs text-muted-foreground tabular-nums"
    >
      {counts}
    </span>
  )
}

interface ArchiveButtonProps {
  row: AgentRow
  /** Archive agents is on: Archive keeps a slot of its own at the row's end. */
  pinned: boolean
  swap: ArchiveSwap
}

function placeClass(pinned: boolean, swap: ArchiveSwap): string {
  if (pinned) {
    return 'flex pointer-coarse:size-11'
  }
  return cn(ON_ROW, swap.mark === null ? 'pointer-coarse:size-11' : WIDE_HIT)
}

/** Archive agents gives Archive a slot; else a row opens one only with no mark to cover. */
function slotClass(archiving: boolean, swap: ArchiveSwap): string {
  if (archiving) {
    return 'block'
  }
  return swap.mark === null ? SLOT_ON_ROW : 'hidden'
}

/** Archive at the row's end: over its last mark while shown, or in a slot of its own. */
function ArchiveButton({ row, pinned, swap }: ArchiveButtonProps) {
  const { task, status } = row
  const [pending, setPending] = useState(false)
  const busy = status === 'running' || task.status === 'running'
  const archive = async () => {
    setPending(true)
    await archiveWithUndo(task)
    setPending(false)
  }
  const over = !pinned && swap.mark !== null
  return (
    <Hint text={busy ? BUSY_HINT : 'Archive: leaves the list until you restore it'}>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={`Archive ${task.title}`}
        aria-disabled={busy || pending}
        style={over ? { width: swap.width } : undefined}
        className={cn(
          'absolute inset-y-0 right-3 my-auto text-muted-foreground hover:bg-background dark:hover:bg-background',
          'aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground',
          placeClass(pinned, swap),
        )}
        onClick={() => {
          if (!busy && !pending) {
            void archive()
          }
        }}
      >
        <Archive />
      </Button>
    </Hint>
  )
}

/** One agent as one line, the same height whatever it holds, with Archive at its end. */
export function AgentListRow({ row, selected, draggable, place, archiving, onOpen }: AgentListRowProps) {
  const { task, running, status } = row
  const reason = reasonLine(task, status)
  const under = row.under ?? null
  const startedBy = under === null ? null : `Started by ${under}`
  const { rowRef, swap, measure } = useArchiveSwap()
  const swapped = (mark: string) => (!archiving && swap.mark === mark ? SWAPPED : undefined)
  return (
    <div className="group/row relative">
      <div data-task-id={task.id}>
        <button
          ref={rowRef}
          type="button"
          onPointerEnter={measure}
          onFocus={measure}
          {...agentColorAttr(task.color)}
          title={[rowHint(task, task.updated_at), status, reason, startedBy].filter((line) => line !== null).join('\n')}
          draggable={draggable}
          onDragStart={(event) => {
            event.dataTransfer.setData(AGENT_DRAG_TYPE, task.id)
            event.dataTransfer.setData('text/plain', task.title)
          }}
          onClick={() => {
            onOpen(task.id)
          }}
          className={cn(
            ROW,
            'agent-stripe group-hover/row:bg-accent',
            selected && (task.color === null ? 'bg-accent' : 'agent-tint'),
            under !== null && 'pl-5',
          )}
        >
          <ModAgentAccent status={status} subagents={running} agent={task} place={place} className={ACCENT} />
          {startedBy !== null && (
            <CornerDownRight
              data-testid="agent-delegate-mark"
              className="size-3 shrink-0 text-muted-foreground"
              aria-label={startedBy}
            />
          )}
          {task.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="Pinned" />}
          <span className={cn('min-w-0 truncate text-sm font-medium', reason === null ? 'flex-1' : 'shrink-[100]')}>
            {task.title}
          </span>
          <StatusLine text={reason} hint={false} className="flex-[1_1_10ch]" />
          <span data-row-mark="sandbox" className={cn(MARK, swapped('sandbox'))}>
            <UnsandboxedBadge task={task} />
          </span>
          <span data-row-mark="runtime" className={cn(MARK, swapped('runtime'))}>
            <RuntimeBadge task={task} />
          </span>
          <span data-row-mark="todo" className={cn(MARK, swapped('todo'))}>
            <TodoCount todos={task.todos} />
          </span>
          <span data-row-mark="unseen" className={cn(MARK, swapped('unseen'))}>
            {task.unseen && <UnseenDot />}
          </span>
          <StatusLight status={status} place={place} subagents={running} agent={task} className={swapped('light')} />
          <span aria-hidden className={cn('w-6 shrink-0 pointer-coarse:w-11', slotClass(archiving, swap))} />
        </button>
      </div>
      <ArchiveButton row={row} pinned={archiving} swap={swap} />
    </div>
  )
}
