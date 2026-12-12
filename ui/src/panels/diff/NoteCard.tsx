import { Check, Minus, MessageSquareText, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { type LineNote, NOTE_MAX, quoteLine, rangeLabel } from './line-notes'

/** Pinned to the visible width of the sideways-scrolling diff, so a long line never pushes it off. */
const PINNED = 'sticky left-0 w-[100cqw] px-2 py-1.5 font-sans'

const ICON_BUTTON = 'pointer-coarse:size-11'

/** Shortens or lengthens a note's range, one line at a time within its hunk. */
export interface RangeStepper {
  fewer: (() => void) | null
  more: (() => void) | null
}

/** The field a note is written in, under its line, with Save and Cancel and an optional range. */
export function NoteEditor({
  label,
  initial,
  range,
  onSave,
  onCancel,
}: {
  label: string
  initial: string
  range: RangeStepper | null
  onSave: (text: string) => void
  onCancel: () => void
}) {
  const [text, setText] = useState(initial)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.querySelector('textarea')?.focus({ preventScroll: true })
    box.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const blank = text.trim() === ''
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !blank) {
      e.preventDefault()
      onSave(text)
    }
  }
  return (
    <div ref={box} className={PINNED} data-note-editor="">
      <div
        role="group"
        aria-label={`Note on ${label.toLowerCase()}`}
        className="flex flex-col gap-2 rounded-[10px] border border-border bg-card p-2.5 shadow-sm"
      >
        <div className="flex items-center gap-1.5 text-meta text-muted-foreground">
          <MessageSquareText aria-hidden className="size-3.5" />
          <span className="tabular-nums">{label}</span>
          {range !== null && (
            <span className="ml-auto flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="One line fewer"
                disabled={range.fewer === null}
                onClick={range.fewer ?? undefined}
                className={ICON_BUTTON}
              >
                <Minus />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="One line more"
                disabled={range.more === null}
                onClick={range.more ?? undefined}
                className={ICON_BUTTON}
              >
                <Plus />
              </Button>
            </span>
          )}
        </div>
        <FindableTextarea
          aria-label={`Note on ${label.toLowerCase()}`}
          placeholder="What should change here?"
          value={text}
          maxLength={NOTE_MAX}
          rows={2}
          onChange={(e) => {
            setText(e.target.value)
          }}
          onKeyDown={onKeyDown}
          className="max-h-32 min-h-14 rounded-lg bg-background text-ui md:text-ui"
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel} className="pointer-coarse:h-11 pointer-coarse:px-4">
            <X />
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={blank}
            onClick={() => {
              onSave(text)
            }}
            className="pointer-coarse:h-11 pointer-coarse:px-4"
          >
            <Check />
            Save
          </Button>
        </div>
      </div>
    </div>
  )
}

/** A saved note under its line: what it says, with Edit and Remove; a moved line shows its quote. */
export function NoteCard({ note, onEdit, onRemove }: { note: LineNote; onEdit: () => void; onRemove: () => void }) {
  const label = rangeLabel(note.from, note.to)
  const moved = note.changed
  return (
    <div className={PINNED}>
      <div
        role="group"
        aria-label={`Note on ${label.toLowerCase()}`}
        className="flex items-start gap-2 rounded-[10px] border border-border bg-card py-1.5 pr-1.5 pl-2.5"
      >
        <MessageSquareText aria-hidden className="mt-1 size-3.5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 py-0.5">
          <p className={cn('text-meta text-muted-foreground tabular-nums', moved && 'text-foreground')}>
            {label}
            {moved && <span className="text-muted-foreground">: the line has changed</span>}
          </p>
          {moved && <p className="truncate font-mono text-meta text-muted-foreground">{quoteLine(note.quote)}</p>}
          <p className="text-ui break-words whitespace-pre-wrap">{note.text}</p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Edit note on ${label.toLowerCase()}`}
          onClick={onEdit}
          className={ICON_BUTTON}
        >
          <Pencil />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove note on ${label.toLowerCase()}`}
          onClick={onRemove}
          className={ICON_BUTTON}
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  )
}
