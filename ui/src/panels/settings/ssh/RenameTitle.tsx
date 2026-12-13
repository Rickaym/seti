import { Pencil } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { InlineEdit } from '@/components/InlineEdit'
import { Button } from '@/components/ui/button'

/**
 * A page title renamed in place: double-click it or press the pencil; Enter or leaving the field
 * saves, Escape cancels. `onRename` says whether the new name was saved.
 */
export function RenameTitle({
  name,
  label,
  note,
  onRename,
}: {
  name: string
  /** What the pencil does, such as "Rename host"; the field is labelled "New name". */
  label: string
  /** A line under the field while renaming. */
  note?: string
  onRename: (next: string) => Promise<boolean>
}) {
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const start = () => {
    setEditing(true)
  }
  const save = async (next: string | null) => {
    if (next === null) {
      setEditing(false)
      return
    }
    setSaving(true)
    const saved = await onRename(next)
    setSaving(false)
    if (saved) {
      setEditing(false)
    }
  }
  if (editing) {
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <InlineEdit
          value={name}
          label="New name"
          readOnly={saving}
          className="w-80 font-heading text-heading max-md:w-full max-md:text-subheading"
          onDone={(next) => void save(next)}
        />
        {note !== undefined && <p className="text-xs text-muted-foreground">{note}</p>}
      </div>
    )
  }
  return (
    <div className="flex min-w-0 items-center gap-2">
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- pencil is the keyboard way */}
      <h2 className="min-w-0 truncate font-heading text-heading max-md:text-subheading" onDoubleClick={start}>
        {name}
      </h2>
      <Hint text={`${label}; Enter saves, Escape cancels`}>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          className="-ml-1 shrink-0 text-muted-foreground"
          onClick={start}
        >
          <Pencil />
        </Button>
      </Hint>
    </div>
  )
}
