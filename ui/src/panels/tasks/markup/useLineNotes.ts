import { useState } from 'react'
import { span, tidyNote, type LineNote, type LineRange } from '@/lib/line-notes'

export interface LineNotes {
  notes: readonly LineNote[]
  /** The lines picked for the note being written, or null when none are. */
  range: LineRange | null
  /** The note being changed, by its place in `notes`; null while writing a new one. */
  editing: number | null
  text: string
  setText: (text: string) => void
  /** Picks a line, or runs the pick from the first line picked to this one. */
  pick: (line: number, extend: boolean) => void
  /** Picks a line on a touch screen: a second tap after a single line runs the pick to it. */
  tap: (line: number) => void
  /** Moves the pick's end by `by` lines within the file, keeping its start when extending. */
  step: (by: number, extend: boolean, total: number) => number
  /** Keeps the note being written; false when it has no lines or no text. */
  save: () => boolean
  edit: (index: number) => void
  remove: (index: number) => void
  clearAll: () => void
  /** Drops the pick and the note being written; false when there was none. */
  cancel: () => boolean
  /** The notes with the one being written, if it has lines and text. */
  final: () => LineNote[]
}

/** The notes of one text file while its dialog is open, and the note being written. */
export function useLineNotes(initial: readonly LineNote[]): LineNotes {
  const [notes, setNotes] = useState<readonly LineNote[]>(initial)
  const [anchor, setAnchor] = useState<number | null>(null)
  const [end, setEnd] = useState<number | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [text, setText] = useState('')
  const range = anchor === null || end === null ? null : span(anchor, end)

  const pick = (line: number, extend: boolean) => {
    if (!extend || anchor === null) {
      setAnchor(line)
    }
    setEnd(line)
  }

  const written = (): LineNote | null => {
    const note = tidyNote(text)
    return range === null || note === '' ? null : { ...range, text: note }
  }

  const cancel = () => {
    const had = range !== null || text !== '' || editing !== null
    setAnchor(null)
    setEnd(null)
    setEditing(null)
    setText('')
    return had
  }

  const final = () => {
    const note = written()
    if (note === null) {
      return [...notes]
    }
    return editing === null ? [...notes, note] : notes.map((other, i) => (i === editing ? note : other))
  }

  return {
    notes,
    range,
    editing,
    text,
    setText,
    pick,
    tap: (line) => {
      pick(line, range !== null && range.from === range.to && line !== anchor)
    },
    step: (by, extend, total) => {
      const at = Math.min(total, Math.max(1, (end ?? 0) + by))
      pick(at, extend)
      return at
    },
    save: () => {
      if (written() === null) {
        return false
      }
      setNotes(final())
      cancel()
      return true
    },
    edit: (index) => {
      const note = notes[index]
      if (note !== undefined) {
        setAnchor(note.from)
        setEnd(note.to)
        setEditing(index)
        setText(note.text)
      }
    },
    remove: (index) => {
      setNotes(notes.filter((_, i) => i !== index))
      if (editing !== null) {
        cancel()
      }
    },
    clearAll: () => {
      setNotes([])
      cancel()
    },
    cancel,
    final,
  }
}
