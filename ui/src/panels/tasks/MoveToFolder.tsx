import { cleanFolderPath, folderKey, type Task } from '@seti/shared'
import { Folder, FolderPlus, FolderX } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Command, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useNarrow } from '@/hooks/useMedia'
import { useTasks } from '@/hooks/useTasks'
import { folderPaths } from '@/panels/tasks/folder-tree'
import { MOVE_TO_FOLDER, moveToFolder, type Movable } from '@/panels/tasks/list-folder-actions'

/** The most folder names the picker suggests at once. */
const SUGGESTED = 8

/** The folders that hold the typed text; the typed path first, as an existing folder spells it. */
function choices(folders: readonly string[], text: string): { typed: string | null; rest: string[] } {
  const cleaned = cleanFolderPath(text)
  const query = folderKey(text.trim())
  const typed =
    'path' in cleaned ? (folders.find((f) => folderKey(f) === folderKey(cleaned.path)) ?? cleaned.path) : null
  const rest = folders.filter((f) => folderKey(f).includes(query) && f !== typed).slice(0, SUGGESTED)
  return { typed, rest }
}

/** A field that suggests the workspace's folders as you type, with No folder; Enter applies. */
export function FolderPicker({ task, onDone }: { task: Movable & Pick<Task, 'workspace_id'>; onDone: () => void }) {
  const { tasks } = useTasks()
  const [text, setText] = useState('')
  const folders = useMemo(
    () => folderPaths(tasks.filter((other) => other.workspace_id === task.workspace_id)),
    [tasks, task.workspace_id],
  )
  const { typed, rest } = choices(folders, text)
  const cleaned = cleanFolderPath(text)
  const pick = (folder: string | null) => {
    onDone()
    void moveToFolder(task, folder)
  }
  const isNew = typed !== null && !folders.includes(typed)
  return (
    <Command shouldFilter={false} label="Folder name" className="bg-transparent">
      <CommandInput
        value={text}
        onValueChange={setText}
        placeholder="Customers/Acme"
        maxLength={80}
        className="text-ui"
      />
      <CommandList aria-label="Folder suggestions">
        {typed !== null && (
          <CommandItem
            value={`typed:${typed}`}
            onSelect={() => {
              pick(typed)
            }}
          >
            {isNew ? <FolderPlus /> : <Folder />}
            <span className="min-w-0 flex-1 truncate">{typed}</span>
            {isNew && <span className="shrink-0 text-meta text-muted-foreground">New</span>}
          </CommandItem>
        )}
        {rest.map((folder) => (
          <CommandItem
            key={folder}
            value={`folder:${folder}`}
            onSelect={() => {
              pick(folder)
            }}
          >
            <Folder />
            <span className="min-w-0 flex-1 truncate">{folder}</span>
          </CommandItem>
        ))}
        {task.folder !== null && (
          <CommandItem
            value="none"
            onSelect={() => {
              pick(null)
            }}
          >
            <FolderX />
            No folder
          </CommandItem>
        )}
      </CommandList>
      {'error' in cleaned && text.trim() !== '' && (
        <p role="status" className="px-3.5 pb-2.5 text-meta text-muted-foreground">
          {cleaned.error}
        </p>
      )}
    </Command>
  )
}

/** The picker in a bottom sheet, for a phone. */
export function MoveToFolderSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <SheetContent side="bottom" showCloseButton={false} aria-describedby={undefined} className="gap-0 p-0 pb-2">
        <SheetTitle className="sr-only">{MOVE_TO_FOLDER}</SheetTitle>
        <FolderPicker task={task} onDone={onClose} />
      </SheetContent>
    </Sheet>
  )
}

/** The agent's folder in its settings: a button naming it that opens the picker. */
export function TaskFolder({ task }: { task: Task }) {
  const narrow = useNarrow()
  const [open, setOpen] = useState(false)
  const close = () => {
    setOpen(false)
  }
  const label = task.folder ?? 'None'
  const button = (onClick?: () => void) => (
    <Button
      variant="outline"
      size="sm"
      aria-label={`${MOVE_TO_FOLDER}, now ${label}`}
      className="max-w-56"
      onClick={onClick}
    >
      <Folder />
      <span className="min-w-0 truncate">{label}</span>
    </Button>
  )
  if (narrow) {
    return (
      <>
        {button(() => {
          setOpen(true)
        })}
        {open && <MoveToFolderSheet task={task} onClose={close} />}
      </>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint text="The folder the agent sits in on the agent list">
        <PopoverTrigger asChild>{button()}</PopoverTrigger>
      </Hint>
      <PopoverContent align="end" aria-label={MOVE_TO_FOLDER} className="w-72 gap-0 overflow-hidden rounded-xl p-0">
        <FolderPicker task={task} onDone={close} />
      </PopoverContent>
    </Popover>
  )
}
