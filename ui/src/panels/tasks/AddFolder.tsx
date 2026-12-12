import type { Task, TaskFolderInput } from '@seti/shared'
import { FolderPlus, Lock } from 'lucide-react'
import { useState, type SyntheticEvent } from 'react'
import { apiPost, errorText } from '@/api'
import { ToggleButton } from '@/components/ToggleButton'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'
import { FOLDERS_APPLY } from '@/panels/tasks/folder-actions'

/** Gives the agent another folder by its absolute path, read only unless the user turns that off. */
export function AddFolder({
  task,
  onChanged,
  initialPath = '',
}: {
  task: Task
  onChanged: () => void
  /** The folder to offer, such as one the sandbox refused. */
  initialPath?: string
}) {
  const [path, setPath] = useState(initialPath)
  const [readOnly, setReadOnly] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const body: TaskFolderInput = { path, read_only: readOnly }
      await apiPost<Task>(`/tasks/${task.id}/folders`, body)
      toast.success(`Added ${path.trim()}. ${FOLDERS_APPLY}`)
      setPath('')
      onChanged()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="flex min-w-0 flex-col gap-1.5" onSubmit={(e) => void submit(e)}>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Input
          aria-label="Folder path"
          autoComplete="off"
          spellCheck={false}
          className="h-8 min-w-0 flex-1 basis-48 font-mono text-xs"
          placeholder="/srv/team/hiring"
          value={path}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : `folder-error-${task.id}`}
          onChange={(e) => {
            setPath(e.target.value)
            setError(null)
          }}
        />
        <ToggleButton
          pressed={readOnly}
          onPressedChange={setReadOnly}
          icon={Lock}
          label="Read only"
          hint={
            readOnly
              ? 'The agent can read this folder and load its skills, but not change it.'
              : 'The agent can read and change this folder.'
          }
        />
        <Button type="submit" variant="outline" size="sm" disabled={busy || path.trim() === ''}>
          <FolderPlus />
          Add folder
        </Button>
      </div>
      {error !== null && (
        <p id={`folder-error-${task.id}`} role="alert" className="text-xs break-normal text-destructive">
          {error}
        </p>
      )}
      <p className="text-xs break-normal text-muted-foreground">
        {FOLDERS_APPLY}; skills in its .claude folder join the menu.
      </p>
    </form>
  )
}
