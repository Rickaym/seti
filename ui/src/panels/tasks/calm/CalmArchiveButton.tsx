import { Archive } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { AgentRow } from '@/panels/tasks/agent-list'
import { archiveWithUndo } from '@/panels/tasks/useArchive'

/** The marks at a row's end step aside while Archive shows over them. */
export const FADES_FOR_ARCHIVE = 'group-hover/row:opacity-0 [@media(hover:hover)]:group-has-focus-visible/row:opacity-0'

/** Archive where a pointer hovers: unseen but in the tab order until the row has it or focus. */
const ON_ROW =
  'pointer-events-none hidden opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 group-has-focus-visible/row:opacity-100 [@media(hover:hover)]:flex'

const BUSY_HINT = 'Stop the agent to archive it'

/** Archive at the row's top end, over its last fact; with Archive agents on, on every row. */
export function CalmArchiveButton({ row, pinned }: { row: AgentRow; pinned: boolean }) {
  const { task, status } = row
  const [pending, setPending] = useState(false)
  const busy = status === 'running' || task.status === 'running'
  const archive = async () => {
    setPending(true)
    await archiveWithUndo(task)
    setPending(false)
  }
  return (
    <Hint text={busy ? BUSY_HINT : 'Archive: leaves the list until you restore it'}>
      <Button
        variant="outline"
        size="icon-xs"
        aria-label={`Archive ${task.title}`}
        aria-disabled={busy || pending}
        className={cn(
          'absolute top-1.5 right-1.5 rounded-md bg-card text-muted-foreground shadow-none dark:bg-card pointer-coarse:top-0 pointer-coarse:size-11 pointer-coarse:border-0 pointer-coarse:bg-transparent',
          'aria-disabled:cursor-not-allowed aria-disabled:[&_svg]:opacity-50',
          pinned ? 'flex' : ON_ROW,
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
