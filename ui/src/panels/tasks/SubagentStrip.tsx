import { Network } from 'lucide-react'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { subagentMarks, type SubagentRow } from '@/lib/subagent-rows'
import { SUBTASK_LABEL, subtaskCounts } from '@/lib/subtasks'
import { SubtaskLight } from '@/panels/tasks/StatusPill'
import { SubagentList } from '@/panels/tasks/SubagentList'

/** "3 subagents" and a light with the count of each status. */
function SubagentCounts({ rows }: { rows: readonly SubagentRow[] }) {
  return (
    <>
      <Network className="size-3.5 shrink-0" aria-hidden />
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
      <div className="flex h-7 items-center gap-1.5 border-b border-border/60 px-3 text-meta text-muted-foreground">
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
