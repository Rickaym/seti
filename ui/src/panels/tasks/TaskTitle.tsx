import type { Task } from '@seti/shared'
import { Pencil } from 'lucide-react'
import type { ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { InlineEdit } from '@/components/InlineEdit'
import { DetailTitle } from '@/components/SplitPane'
import { Button } from '@/components/ui/button'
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
  /** One truncated line in the Calm header's crumb, the pencil showing on hover or focus. */
  calm?: boolean
  /** What follows the name before the pencil in Calm, such as the state mark. */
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

/** The agent's name in its header; the pencil edits it in place. */
export function TaskTitle(props: TaskTitleProps) {
  const { task, onChanged, draft, onDraftChange: setDraft, compact = false, calm = false, trailing } = props
  const rename = () => {
    setDraft(task.title)
  }
  if (draft !== null) {
    const field = (
      <InlineEdit
        value={draft}
        label="Agent name"
        maxLength={TITLE_MAX}
        className="flex-1 text-lg font-semibold max-md:text-base md:text-lg"
        onDone={(title) => {
          setDraft(null)
          if (title !== null && title !== task.title) {
            void renameTask(task, title, onChanged)
          }
        }}
      />
    )
    return calm ? (
      <>
        {field}
        {trailing}
      </>
    ) : (
      field
    )
  }

  if (compact) {
    return <DetailTitle oneLine>{task.title}</DetailTitle>
  }
  if (calm) {
    return (
      <>
        <h2 className="min-w-0 truncate text-[0.9375rem] font-semibold dense:text-sm">{task.title}</h2>
        {trailing}
        <RenameButton className={CALM_PENCIL} onClick={rename} />
      </>
    )
  }
  return (
    <>
      <DetailTitle>{task.title}</DetailTitle>
      <RenameButton className="-ml-1 shrink-0 text-muted-foreground" onClick={rename} />
    </>
  )
}
