import type { Task } from '@seti/shared'
import { Pencil } from 'lucide-react'
import type { ReactNode } from 'react'
import { PAGE_TITLE } from '@/components/CalmPageBar'
import { Hint } from '@/components/Hint'
import { InlineEdit } from '@/components/InlineEdit'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { renameTask } from '@/panels/tasks/rename'

const TITLE_MAX = 200

interface TaskTitleProps {
  task: Pick<Task, 'id' | 'title'>
  onChanged: () => void
  /** The name renaming starts from, or null while not renaming; held so a menu can start it. */
  draft: string | null
  onDraftChange: (draft: string | null) => void
  /** One truncated line and no pencil, for the phone header whose actions menu offers Rename. */
  compact?: boolean
  /** What follows the name before the pencil, such as the state mark. */
  trailing?: ReactNode
}

function RenameButton({ className, onClick }: { className: string; onClick: () => void }) {
  return (
    <Hint text="Rename agent; its group chat handle stays">
      <Button variant="ghost" size="icon-xs" aria-label="Rename agent" className={className} onClick={onClick}>
        <Pencil />
      </Button>
    </Hint>
  )
}

const CALM_PENCIL =
  'shrink-0 text-muted-foreground opacity-0 group-hover/title:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100'

/** The agent's name in its header on one truncated line; the pencil, on hover or focus, edits it. */
export function TaskTitle(props: TaskTitleProps) {
  const { task, onChanged, draft, onDraftChange: setDraft, compact = false, trailing } = props
  const rename = () => {
    setDraft(task.title)
  }
  if (draft !== null) {
    const field = (
      <InlineEdit
        value={draft}
        label="Agent name"
        maxLength={TITLE_MAX}
        className="flex-1 font-heading text-subheading"
        onDone={(title) => {
          setDraft(null)
          if (title !== null && title !== task.title) {
            void renameTask(task, title, onChanged)
          }
        }}
      />
    )
    return (
      <>
        {field}
        {trailing}
      </>
    )
  }

  if (compact) {
    return <h2 className={cn('min-w-0 flex-1', PAGE_TITLE, 'in-data-agent-frame:text-ui')}>{task.title}</h2>
  }
  return (
    <>
      <h2 className="min-w-0 truncate font-heading text-subheading dense:text-ui">{task.title}</h2>
      {trailing}
      <RenameButton className={CALM_PENCIL} onClick={rename} />
    </>
  )
}
