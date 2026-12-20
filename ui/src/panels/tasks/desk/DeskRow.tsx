import type { AgentDesk, DeskAuthor, Task } from '@seti/shared'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiDelete, apiGet, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { refreshTasks } from '@/hooks/useTasks'
import { toast } from '@/lib/toast'
import { DeskDialog } from './DeskDialog'
import { DeskSwitch } from './DeskSwitch'

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

const NONE: AgentDesk = { desk: null, unreadable: null, enabled: false }

function authorName(author: DeskAuthor): string {
  switch (author.by) {
    case 'user':
      return 'you'
    case 'ea':
      return 'the EA'
    case 'agent':
      return author.title ?? 'an agent that is gone'
  }
}

/** What the row says the desk holds, and the detail its tooltip gives. */
function summaryOf({ desk, unreadable, enabled }: AgentDesk): { text: string; detail: string } {
  if (unreadable !== null) {
    return { text: 'Needs saving', detail: unreadable.reason }
  }
  if (desk === null) {
    return { text: 'None', detail: 'No desk yet: a form people will use this agent through' }
  }
  return {
    text: `${enabled ? 'On' : 'Off'}, ${plural(desk.definition.actions.length, 'action')}`,
    detail: `Revision ${String(desk.revision)}, saved by ${authorName(desk.updated_by)}`,
  }
}

/** The agent's desk in its settings: what it holds and who saved it, then Edit or New. */
export function DeskRow({ task }: { task: Task }) {
  const [read, setRead] = useState<AgentDesk | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const confirm = useConfirm()
  useEffect(() => {
    let live = true
    apiGet<AgentDesk>(`/tasks/${task.id}/desk`)
      .then((found) => {
        if (live) {
          setRead(found)
        }
      })
      .catch((e: unknown) => {
        toast.error(errorText(e))
      })
    return () => {
      live = false
    }
  }, [task.id])
  const remove = async () => {
    const message = `Remove the desk of "${task.title}"? Its form and brief go with it.`
    if (!(await confirm({ title: 'Remove desk', message, confirmLabel: 'Remove', variant: 'destructive' }))) {
      return
    }
    try {
      await apiDelete(`/tasks/${task.id}/desk`)
      setRead(NONE)
      refreshTasks()
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  if (read === undefined) {
    return null
  }
  const { desk, unreadable } = read
  const stored = desk !== null || unreadable !== null
  const summary = summaryOf(read)
  return (
    <div data-testid="desk-row" className="flex w-full min-w-0 flex-col items-end gap-0.5">
      <div className="flex min-w-0 items-center gap-1">
        <span data-testid="desk-summary" className="truncate text-meta text-muted-foreground">
          {summary.text}
        </span>
        {desk !== null && <DeskSwitch taskId={task.id} on={read.enabled} onChange={setRead} />}
        <Hint text={desk === null ? 'Start a desk: a form people will use this agent through' : 'Edit the desk'}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setOpen(true)
            }}
          >
            {desk === null ? <Plus /> : <Pencil />}
            {desk === null ? 'New' : 'Edit'}
          </Button>
        </Hint>
        {stored && (
          <Hint text="Remove the desk">
            <Button size="icon-sm" variant="ghost" aria-label="Remove desk" onClick={() => void remove()}>
              <Trash2 />
            </Button>
          </Hint>
        )}
      </div>
      {stored && (
        <span data-testid="desk-detail" className="max-w-full truncate text-meta text-muted-foreground">
          {summary.detail}
        </span>
      )}
      {open && (
        <DeskDialog
          taskId={task.id}
          title={task.title}
          desk={desk}
          revision={desk?.revision ?? unreadable?.revision ?? null}
          onSaved={(saved) => {
            setRead({ desk: saved, unreadable: null, enabled: read.enabled })
          }}
          onClose={() => {
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}
