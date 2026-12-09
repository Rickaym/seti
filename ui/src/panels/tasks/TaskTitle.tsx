import type { Task } from '@seti/shared'
import { Pencil } from 'lucide-react'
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
}

/** The agent's name in its header; the pencil edits it in place. */
export function TaskTitle({ task, onChanged, draft, onDraftChange: setDraft, compact = false }: TaskTitleProps) {
  if (draft !== null) {
    return (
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
  }

  if (compact) {
    return <DetailTitle oneLine>{task.title}</DetailTitle>
  }
  return (
    <>
      <DetailTitle>{task.title}</DetailTitle>
      <Hint text="Rename agent; its group chat handle stays">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Rename agent"
          className="-ml-1 shrink-0 text-muted-foreground"
          onClick={() => {
            setDraft(task.title)
          }}
        >
          <Pencil />
        </Button>
      </Hint>
    </>
  )
}
