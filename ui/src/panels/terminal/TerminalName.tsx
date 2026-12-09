import { TERMINAL_NAME_MAX } from '@seti/shared'
import { InlineEdit } from '@/components/InlineEdit'
import { cn } from '@/lib/utils'

interface TerminalNameProps {
  name: string
  label: string
  /** Gets a new, non-blank name. */
  onCommit: (name: string) => void
  onDone: () => void
  className?: string
}

/** Edits a terminal's name in place: Enter or leaving keeps it, Escape cancels. */
export function TerminalName({ name, label, onCommit, onDone, className }: TerminalNameProps) {
  return (
    <InlineEdit
      value={name}
      label={label}
      maxLength={TERMINAL_NAME_MAX}
      className={cn('h-6 shrink px-1.5 py-0 text-xs', className)}
      onDone={(next) => {
        if (next !== null) {
          onCommit(next)
        }
        onDone()
      }}
    />
  )
}
