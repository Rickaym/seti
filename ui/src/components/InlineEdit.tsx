import { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export interface InlineEditProps {
  /** The saved value the field starts from. */
  value: string
  /** The field's name for screen readers, such as "Agent name". */
  label: string
  /** The trimmed new value from Enter or leaving the field; null for Esc, a blank or no change. */
  onDone: (next: string | null) => void
  maxLength?: number
  /** Locks the field while its value saves. */
  readOnly?: boolean
  /** Elements matching this may take focus without ending the edit, such as the menu that opened it. */
  keepFocusFrom?: string
  className?: string
}

/** A value edited in place: Enter or leaving the field keeps it, Esc puts it back. */
export function InlineEdit({
  value,
  label,
  onDone,
  maxLength,
  readOnly = false,
  keepFocusFrom,
  className,
}: InlineEditProps) {
  const [draft, setDraft] = useState(value)
  const field = useRef<HTMLInputElement>(null)
  const settled = useRef(false)

  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])

  useEffect(() => {
    const input = field.current
    if (input === null) {
      return undefined
    }
    // A native listener, so Esc stops here before a window or dialog listener closes its frame.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        event.preventDefault()
        settled.current = true
        onDone(null)
      }
    }
    input.addEventListener('keydown', onEscape)
    return () => {
      input.removeEventListener('keydown', onEscape)
    }
  }, [onDone])

  const commit = () => {
    settled.current = true
    const next = draft.trim()
    onDone(next === '' || next === value ? null : next)
  }

  return (
    <Input
      ref={field}
      aria-label={label}
      autoComplete="off"
      value={draft}
      maxLength={maxLength}
      readOnly={readOnly}
      className={cn('h-8 min-w-0', className)}
      onChange={(event) => {
        settled.current = false
        setDraft(event.target.value)
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') {
          event.preventDefault()
          commit()
        }
      }}
      onBlur={(event) => {
        const to = event.relatedTarget
        if (keepFocusFrom !== undefined && to instanceof HTMLElement && to.closest(keepFocusFrom) !== null) {
          event.currentTarget.focus()
          return
        }
        if (!settled.current) {
          commit()
        }
      }}
    />
  )
}
