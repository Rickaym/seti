import type { ChangeHunk, ChangeLine, FileChange } from '@seti/shared'
import { Plus } from 'lucide-react'
import { useEffect, useState, type MouseEvent } from 'react'
import { cn } from '@/lib/utils'
import { NoteCard, NoteEditor, type RangeStepper } from './NoteCard'
import { anchorOf, type LineNote, type NotePlace, placeNote, rangeLabel } from './line-notes'
import { review, useReview } from './review-draft'

const ROW: Record<ChangeLine['kind'], string> = {
  same: 'text-muted-foreground',
  add: 'bg-diff-add/15 text-foreground',
  del: 'bg-diff-del/15 text-foreground',
}

const MARK: Record<ChangeLine['kind'], string> = { same: '', add: '+', del: '-' }

const LINE = 'grid grid-cols-[3.25rem_1rem_minmax(0,1fr)] pr-3 leading-relaxed whitespace-pre pointer-coarse:leading-6'

/** The file a diff shows: its repository's id and folder, and its path inside it. */
export interface DiffPlace {
  clone: string
  root: string
  path: string
}

/** The note being written: a saved one's id or null for a new one, and its lines when it has them. */
interface Editing {
  noteId: string | null
  at: NotePlace | null
}

interface Placed {
  note: LineNote
  at: NotePlace | null
}

/** What a hunk's header row says: its ranges, or that the whole file is new or gone. */
function hunkLabel(hunk: ChangeHunk, status: FileChange['status']): string {
  if (status === 'added') {
    return 'New file'
  }
  return status === 'deleted' ? 'Deleted file' : hunk.header
}

const within = (at: NotePlace | null, hunk: number, line: number) =>
  at !== null && at.hunk === hunk && line >= at.from && line <= at.to

/** One numbered line; its add control shows on hover or focus, and on a phone covers the line. */
function Row({ line, noted, onAdd }: { line: ChangeLine; noted: boolean; onAdd: (e: MouseEvent) => void }) {
  const anchor = anchorOf(line)
  return (
    <div className={cn(LINE, ROW[line.kind], 'group/line relative')}>
      <span
        className={cn(
          'pr-2 text-right text-muted-foreground/70 tabular-nums select-none',
          noted && 'font-semibold text-primary',
        )}
      >
        {anchor?.line}
      </span>
      <span
        aria-hidden
        className={cn('select-none', line.kind === 'add' && 'text-diff-add', line.kind === 'del' && 'text-diff-del')}
      >
        {MARK[line.kind]}
      </span>
      <span>{line.text}</span>
      {anchor !== null && (
        <button
          type="button"
          aria-label={`Add a note on ${rangeLabel(anchor, anchor).toLowerCase()}`}
          onClick={onAdd}
          className="focus-ring absolute top-1/2 left-1 flex size-4 -translate-y-1/2 items-center justify-center rounded-[5px] bg-primary text-primary-foreground opacity-0 group-hover/line:opacity-100 focus-visible:opacity-100 pointer-coarse:inset-0 pointer-coarse:size-auto pointer-coarse:translate-y-0 pointer-coarse:rounded-none pointer-coarse:bg-transparent pointer-coarse:opacity-0"
        >
          <Plus aria-hidden className="size-3.5 pointer-coarse:hidden" />
        </button>
      )}
    </div>
  )
}

/** The notes on one file and the one being written, with what saving or stepping does. */
function useFileNotes(taskId: string, place: DiffPlace, hunks: readonly ChangeHunk[]) {
  const { draft } = useReview(taskId)
  const [editing, setEditing] = useState<Editing | null>(null)
  const placed: Placed[] = draft.notes
    .filter((note) => note.clone === place.clone && note.path === place.path)
    .map((note) => ({ note, at: placeNote(note, hunks) }))
  const marks = JSON.stringify(placed.map(({ note, at }): [string, boolean] => [note.id, at === null]))
  useEffect(() => {
    review.markChanged(taskId, new Map(JSON.parse(marks) as [string, boolean][]))
  }, [taskId, marks])
  const lineAt = (at: NotePlace, index: number) => hunks[at.hunk]?.lines[index]
  const save = (text: string) => {
    if (editing === null) {
      return
    }
    const { noteId, at } = editing
    const from = at === null ? undefined : lineAt(at, at.from)
    const to = at === null ? undefined : lineAt(at, at.to)
    const fromAnchor = from === undefined ? null : anchorOf(from)
    const toAnchor = to === undefined ? null : anchorOf(to)
    if (noteId !== null) {
      review.update(taskId, noteId, toAnchor === null ? { text } : { text, to: toAnchor })
    } else if (from !== undefined && fromAnchor !== null && toAnchor !== null) {
      review.add(taskId, { ...place, from: fromAnchor, to: toAnchor, quote: from.text, text })
    }
    setEditing(null)
  }
  const stepper = (): RangeStepper | null => {
    const at = editing?.at ?? null
    const last = at === null ? -1 : (hunks[at.hunk]?.lines.length ?? 0) - 1
    if (editing === null || at === null) {
      return null
    }
    const step = (to: number) => () => {
      setEditing({ ...editing, at: { ...at, to } })
    }
    return { fewer: at.to > at.from ? step(at.to - 1) : null, more: at.to < last ? step(at.to + 1) : null }
  }
  return { placed, editing, setEditing, save, stepper }
}

type FileNotes = ReturnType<typeof useFileNotes>

function editorLabel(notes: FileNotes, lines: readonly ChangeHunk[]): string {
  const at = notes.editing?.at ?? null
  const from = at === null ? undefined : lines[at.hunk]?.lines[at.from]
  const to = at === null ? undefined : lines[at.hunk]?.lines[at.to]
  const a = from === undefined ? null : anchorOf(from)
  const b = to === undefined ? null : anchorOf(to)
  if (a !== null && b !== null) {
    return rangeLabel(a, b)
  }
  const note = notes.placed.find(({ note: each }) => each.id === notes.editing?.noteId)?.note
  return note === undefined ? 'Note' : rangeLabel(note.from, note.to)
}

/** A saved note, or the editor in its place while it is being changed. */
function PlacedNote({ taskId, item, notes, label }: { taskId: string; item: Placed; notes: FileNotes; label: string }) {
  const { note, at } = item
  if (notes.editing?.noteId === note.id) {
    return (
      <NoteEditor
        label={label}
        initial={note.text}
        range={notes.stepper()}
        onSave={notes.save}
        onCancel={() => {
          notes.setEditing(null)
        }}
      />
    )
  }
  return (
    <NoteCard
      note={{ ...note, changed: at === null }}
      onEdit={() => {
        notes.setEditing({ noteId: note.id, at })
      }}
      onRemove={() => {
        review.remove(taskId, note.id)
      }}
    />
  )
}

interface HunkProps {
  taskId: string
  hunk: ChangeHunk
  index: number
  status: FileChange['status']
  notes: FileNotes
  label: string
}

function Hunk({ taskId, hunk, index, status, notes, label }: HunkProps) {
  const { editing, placed, setEditing } = notes
  const add = (line: number) => (e: MouseEvent) => {
    const at = editing?.at ?? null
    if (e.shiftKey && editing?.noteId === null && at?.hunk === index) {
      setEditing({ noteId: null, at: { hunk: index, from: Math.min(at.from, line), to: Math.max(at.to, line) } })
      return
    }
    setEditing({ noteId: null, at: { hunk: index, from: line, to: line } })
  }
  return (
    <>
      <div className={cn(LINE, 'bg-sidebar text-muted-foreground/80')}>
        <span />
        <span />
        <span>{hunkLabel(hunk, status)}</span>
      </div>
      {hunk.lines.map((line, at) => (
        <div key={at}>
          <Row
            line={line}
            noted={within(editing?.at ?? null, index, at) || placed.some((item) => within(item.at, index, at))}
            onAdd={add(at)}
          />
          {placed
            .filter((item) => item.at?.hunk === index && item.at.to === at)
            .map((item) => (
              <PlacedNote key={item.note.id} taskId={taskId} item={item} notes={notes} label={label} />
            ))}
          {editing?.noteId === null && editing.at?.hunk === index && editing.at.to === at && (
            <NoteEditor
              label={label}
              initial=""
              range={notes.stepper()}
              onSave={notes.save}
              onCancel={() => {
                setEditing(null)
              }}
            />
          )}
        </div>
      ))}
    </>
  )
}

/** A file's hunks with numbered lines, each of which can take a note; moved notes come first. */
export function DiffLines({ taskId, place, change }: { taskId: string; place: DiffPlace; change: FileChange }) {
  const notes = useFileNotes(taskId, place, change.hunks)
  const label = editorLabel(notes, change.hunks)
  const moved = notes.placed.filter((item) => item.at === null)
  return (
    <div className="@container overflow-x-auto py-0.5">
      <div className="w-max min-w-full">
        {moved.map((item) => (
          <PlacedNote key={item.note.id} taskId={taskId} item={item} notes={notes} label={label} />
        ))}
        {change.hunks.map((hunk, at) => (
          <Hunk key={at} taskId={taskId} hunk={hunk} index={at} status={change.status} notes={notes} label={label} />
        ))}
      </div>
    </div>
  )
}
