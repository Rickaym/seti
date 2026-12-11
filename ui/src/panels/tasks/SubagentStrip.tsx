import type { SubtaskBrief } from '@seti/shared'
import { ChevronRight, Network } from 'lucide-react'
import { memo, useCallback, useId, useState } from 'react'
import { CountBadge } from '@/components/CountBadge'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useSubagentRows } from '@/hooks/useSubagentRows'
import { subagentMarks, type SubagentRow } from '@/lib/subagent-rows'
import { runningBadge, SUBTASK_LABEL, subagentsLabel, subtaskCounts } from '@/lib/subtasks'
import { cn } from '@/lib/utils'
import { SubtaskLight } from '@/panels/tasks/StatusPill'
import { LINE, SubagentList } from '@/panels/tasks/SubagentList'

const openKey = (taskId: string) => `seti.agent.subagents-open.${taskId}`

function storedOpen(taskId: string): boolean {
  try {
    return localStorage.getItem(openKey(taskId)) === '1'
  } catch {
    return false
  }
}

function storeOpen(taskId: string, open: boolean): void {
  try {
    localStorage.setItem(openKey(taskId), open ? '1' : '0')
  } catch {
    // Storage can be blocked; the choice then lasts for this visit only.
  }
}

/** "3 subagents" and a light with the count of each status. */
function SubagentCounts({ rows }: { rows: readonly SubagentRow[] }) {
  return (
    <>
      <Network className="size-3 shrink-0" aria-hidden />
      <span className="shrink-0 font-semibold text-foreground">
        {rows.length} {rows.length === 1 ? 'subagent' : 'subagents'}
      </span>
      <span aria-hidden className="ml-1.5 flex min-w-0 items-center gap-3 overflow-hidden">
        {subtaskCounts(subagentMarks(rows)).map(({ status, count }) => (
          <span key={status} className="flex shrink-0 items-center gap-1 tabular-nums">
            <SubtaskLight status={status} />
            {count}
            <span className="in-data-agent-frame:hidden max-md:hidden">{SUBTASK_LABEL[status]}</span>
          </span>
        ))}
      </span>
    </>
  )
}

interface SubagentStripProps {
  taskId: string
  subtasks: readonly SubtaskBrief[]
  /** The subagent open in the view, marked in the list. */
  selected?: string | null
}

/** A subagent's siblings and workers under its header: one line of counts, unfolding into rows. */
export const SubagentStrip = memo(function SubagentStripView({
  taskId,
  subtasks,
  selected = null,
}: SubagentStripProps) {
  const [open, setOpen] = useState(() => storedOpen(taskId))
  const list = useId()
  const rows = useSubagentRows(taskId, subtasks)
  if (rows.length === 0) {
    return null
  }
  const toggle = () => {
    setOpen(!open)
    storeOpen(taskId, !open)
  }
  return (
    <section aria-label="Subagents" className="shrink-0 border-b border-border">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        aria-label={subagentsLabel(subagentMarks(rows))}
        onClick={toggle}
        className={cn(
          LINE,
          'focus-ring-inset flex h-7 w-full items-center gap-1.5 text-left text-2xs text-muted-foreground hover:bg-accent pointer-coarse:min-h-11',
        )}
      >
        <ChevronRight className={cn('size-3 shrink-0 transition-transform', open && 'rotate-90')} aria-hidden />
        <SubagentCounts rows={rows} />
      </button>
      {open && (
        <SubagentList
          id={list}
          taskId={taskId}
          rows={rows}
          selected={selected}
          className="max-h-48 border-t border-border/60 in-data-agent-frame:max-h-32"
        />
      )}
    </section>
  )
})

interface SubagentsButtonProps {
  taskId: string
  subtasks: readonly SubtaskBrief[]
  /** The smaller size compact agent headers use. */
  compact?: boolean
}

/** The agent's subagents and workers behind a header button badged with the running count. */
export function SubagentsButton({ taskId, subtasks, compact = false }: SubagentsButtonProps) {
  const [open, setOpen] = useState(false)
  const rows = useSubagentRows(taskId, subtasks)
  const close = useCallback(() => {
    setOpen(false)
  }, [])
  if (rows.length === 0) {
    return null
  }
  const marks = subagentMarks(rows)
  const badge = runningBadge(marks)
  const label = subagentsLabel(marks)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint text="Subagents and agents this agent started">
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size={compact ? 'icon-xs' : 'icon-sm'}
            className="relative"
            aria-label={label}
            data-testid="subagents-button"
          >
            <Network />
            {badge !== null && <CountBadge aria-hidden>{badge}</CountBadge>}
          </Button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        align="end"
        aria-label="Subagents"
        data-testid="subagents-popover"
        className="w-96 gap-0 p-0 max-md:w-[calc(100vw-1.5rem)]"
      >
        <SubagentsBody taskId={taskId} rows={rows} onPick={close} />
      </PopoverContent>
    </Popover>
  )
}

/** The subagents popover's counts and rows; picking a row opens that subagent. */
export function SubagentsBody({
  taskId,
  rows,
  onPick,
}: {
  taskId: string
  rows: readonly SubagentRow[]
  onPick: () => void
}) {
  return (
    <>
      <div className="flex h-7 items-center gap-1.5 border-b border-border/60 px-3 text-2xs text-muted-foreground">
        <SubagentCounts rows={rows} />
      </div>
      <SubagentList taskId={taskId} rows={rows} selected={null} className="max-h-72 [&_button]:px-3" onPick={onPick} />
    </>
  )
}

interface SubagentsSheetProps {
  taskId: string
  rows: readonly SubagentRow[]
  onClose: () => void
}

/** The agent's subagents in a bottom sheet, which the phone's actions menu opens. */
export function SubagentsSheet({ taskId, rows, onClose }: SubagentsSheetProps) {
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <SheetContent
        side="bottom"
        showCloseButton={false}
        aria-describedby={undefined}
        className="gap-0 p-0"
        data-testid="subagents-sheet"
      >
        <SheetTitle className="sr-only">Subagents</SheetTitle>
        <div className="flex min-h-11 items-center gap-1.5 border-b border-border/60 px-3 text-xs text-muted-foreground">
          <SubagentCounts rows={rows} />
        </div>
        <SubagentList
          taskId={taskId}
          rows={rows}
          selected={null}
          className="max-h-[60dvh] [&_button]:px-3"
          onPick={onClose}
        />
      </SheetContent>
    </Sheet>
  )
}
