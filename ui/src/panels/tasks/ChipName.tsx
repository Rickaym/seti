import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Hint } from '@/components/Hint'
import { Input } from '@/components/ui/input'
import type { Attachments } from '@/hooks/useAttachments'
import type { DraftAttachment } from '@/lib/attachments'
import { cn } from '@/lib/utils'

/** The name before its extension, which a rename selects so the extension stays unless edited. */
const stemLength = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? dot : name.length
}

/** Types a new name: Enter or leaving the field keeps it, Esc puts the old one back. */
function RenameField({
  item,
  attachments,
  onDone,
}: {
  item: DraftAttachment
  attachments: Attachments
  onDone: () => void
}) {
  const [value, setValue] = useState(item.name)
  const [problem, setProblem] = useState<string | null>(null)
  const finished = useRef(false)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    field.current?.focus()
  }, [])

  const finish = () => {
    finished.current = true
    onDone()
  }

  const keep = (onRefused: (problem: string) => void) => {
    const refused = attachments.rename(item.key, value)
    if (refused === null) {
      finish()
    } else {
      onRefused(refused)
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== 'Escape') {
      return
    }
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape') {
      finish()
    } else {
      keep(setProblem)
    }
  }

  return (
    <>
      <Input
        ref={field}
        aria-label={`New name for ${item.name}`}
        aria-invalid={problem !== null}
        aria-describedby={problem === null ? undefined : `rename-${item.key}`}
        value={value}
        className="h-6 w-40 px-1.5 text-meta pointer-coarse:h-9"
        onFocus={(e) => {
          e.currentTarget.setSelectionRange(0, stemLength(item.name))
        }}
        onChange={(e) => {
          setValue(e.target.value)
          setProblem(null)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (!finished.current) {
            keep(finish)
          }
        }}
      />
      {problem !== null && (
        <span id={`rename-${item.key}`} role="alert" className="min-w-0 truncate text-destructive">
          {problem}
        </span>
      )}
    </>
  )
}

/** A draft file's name, which renames the file when pressed. */
export function ChipName({
  item,
  attachments,
  shrink,
}: {
  item: DraftAttachment
  attachments: Attachments
  shrink: boolean
}) {
  const [editing, setEditing] = useState(false)
  if (editing) {
    return (
      <RenameField
        item={item}
        attachments={attachments}
        onDone={() => {
          setEditing(false)
        }}
      />
    )
  }
  return (
    <Hint text="Rename the file before sending">
      <button
        type="button"
        aria-label={`Rename ${item.name}`}
        className={cn(
          'focus-ring-inset max-w-40 cursor-text self-stretch truncate pointer-coarse:h-11 pointer-coarse:self-auto rounded-sm font-medium hover:underline',
          shrink ? 'min-w-0' : 'shrink-0',
        )}
        onClick={() => {
          setEditing(true)
        }}
      >
        {item.name}
      </button>
    </Hint>
  )
}
