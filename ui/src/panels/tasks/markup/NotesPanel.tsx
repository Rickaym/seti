import { Eraser, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { byLine, NOTE_CHARS_MAX, rangeLabel, tidyNote } from '@/lib/line-notes'
import { TOUCH } from '@/panels/tasks/markup/MarkupShell'
import { NOTE_FIELD } from '@/panels/tasks/markup/line-scroll'
import type { LineNotes } from '@/panels/tasks/markup/useLineNotes'

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Writes the note for the picked lines; Enter keeps it. */
function NoteForm({ state }: { state: LineNotes }) {
  const { range } = state
  const field = useRef<HTMLInputElement>(null)
  const picked = range === null ? null : rangeLabel(range)
  useEffect(() => {
    if (picked !== null && state.editing !== null) {
      field.current?.focus()
    }
  }, [picked, state.editing])
  if (range === null) {
    return <p className="text-muted-foreground">Pick a line, or a run of lines, to add a note.</p>
  }
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        state.save()
      }}
    >
      <label htmlFor={NOTE_FIELD} className="font-medium">
        {capital(rangeLabel(range))}
      </label>
      <Input
        id={NOTE_FIELD}
        ref={field}
        value={state.text}
        maxLength={NOTE_CHARS_MAX}
        placeholder="What should the agent know here?"
        className="pointer-coarse:h-11"
        onChange={(e) => {
          state.setText(e.target.value)
        }}
      />
      <div className="flex justify-end gap-1.5">
        <Button type="button" variant="ghost" size="sm" className={TOUCH} onClick={state.cancel}>
          <X />
          Cancel
        </Button>
        <Button type="submit" size="sm" className={TOUCH} disabled={tidyNote(state.text) === ''}>
          <Plus />
          {state.editing === null ? 'Add' : 'Save'}
        </Button>
      </div>
    </form>
  )
}

/** The note form and the file's notes in line order, each with jump, edit and delete. */
export function NotesPanel({ state, onJump }: { state: LineNotes; onJump: (line: number) => void }) {
  const ordered = byLine(state.notes).map((note) => ({ note, index: state.notes.indexOf(note) }))
  return (
    <div className="flex min-h-0 flex-col gap-3">
      <NoteForm state={state} />
      {ordered.length > 0 && (
        <section aria-label="Notes" className="flex min-h-0 flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <h3 className="font-medium">Notes</h3>
            <Hint text="Remove every note on this file">
              <Button variant="ghost" size="sm" className={TOUCH} onClick={state.clearAll}>
                <Eraser />
                Clear all
              </Button>
            </Hint>
          </div>
          <ul className="flex min-h-0 flex-col gap-1 overflow-auto">
            {ordered.map(({ note, index }) => (
              <li
                key={`${String(note.from)}-${String(index)}`}
                className="flex items-start gap-1 rounded-lg bg-muted p-1.5"
              >
                <div className="min-w-0 flex-1">
                  <Hint text="Show these lines">
                    <button
                      type="button"
                      className="focus-ring rounded-sm font-medium tabular-nums hover:underline"
                      onClick={() => {
                        onJump(note.from)
                      }}
                    >
                      {capital(rangeLabel(note))}
                    </button>
                  </Hint>
                  <p className="break-words">{note.text}</p>
                </div>
                <Hint text="Change this note">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Edit the note on ${rangeLabel(note)}`}
                    className={TOUCH}
                    onClick={() => {
                      state.edit(index)
                      onJump(note.from)
                    }}
                  >
                    <Pencil />
                  </Button>
                </Hint>
                <Hint text="Delete this note">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Delete the note on ${rangeLabel(note)}`}
                    className={TOUCH}
                    onClick={() => {
                      state.remove(index)
                    }}
                  >
                    <Trash2 />
                  </Button>
                </Hint>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
