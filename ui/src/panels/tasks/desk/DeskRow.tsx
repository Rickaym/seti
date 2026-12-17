import type { AgentDesk, Desk, Task } from '@seti/shared'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiDelete, apiGet, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { toast } from '@/lib/toast'
import { DeskDialog } from './DeskDialog'

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** The agent's desk in its settings: what it holds, and Edit or New to open the editor. */
export function DeskRow({ task }: { task: Task }) {
  const [desk, setDesk] = useState<Desk | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const confirm = useConfirm()
  useEffect(() => {
    let live = true
    apiGet<AgentDesk>(`/tasks/${task.id}/desk`)
      .then((read) => {
        if (live) {
          setDesk(read.desk)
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
      setDesk(null)
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  if (desk === undefined) {
    return null
  }
  const actions = desk?.definition.actions.length ?? 0
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span data-testid="desk-summary" className="truncate text-meta text-muted-foreground">
        {desk === null ? 'None' : `Draft, ${plural(actions, 'action')}`}
      </span>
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
      {desk !== null && (
        <Hint text="Remove the desk">
          <Button size="icon-sm" variant="ghost" aria-label="Remove desk" onClick={() => void remove()}>
            <Trash2 />
          </Button>
        </Hint>
      )}
      {open && (
        <DeskDialog
          taskId={task.id}
          title={task.title}
          desk={desk}
          onSaved={setDesk}
          onClose={() => {
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}
