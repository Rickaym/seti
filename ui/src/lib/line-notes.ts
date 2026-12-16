import { formatLines } from '@seti/shared'

/** A short note on a line or a run of lines of a text attachment, counted from 1. */
export interface LineNote {
  from: number
  to: number
  text: string
}

export interface LineRange {
  from: number
  to: number
}

/** The longest file the notes dialog lays out line by line. */
export const NOTES_LINES_MAX = 5000
export const NOTE_CHARS_MAX = 300

/** The run between two lines, whichever comes first. */
export const span = (a: number, b: number): LineRange => ({ from: Math.min(a, b), to: Math.max(a, b) })

export const rangeLabel = ({ from, to }: LineRange) =>
  from === to ? `line ${String(from)}` : `lines ${String(from)}-${String(to)}`

/** Why a text attachment cannot take line notes, or null when it can. */
export function notesRefusal(lines: number | null): string | null {
  if (lines === null || lines <= NOTES_LINES_MAX) {
    return null
  }
  return `${formatLines(lines)} is too long to add line notes here; the limit is ${formatLines(NOTES_LINES_MAX)}`
}

/** A note as it is kept: one line of text, trimmed and capped. */
export const tidyNote = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, NOTE_CHARS_MAX)

export const byLine = (notes: readonly LineNote[]) =>
  notes.toSorted((a, b) => (a.from === b.from ? a.to - b.to : a.from - b.from))

/** What the agent reads about one file's notes, in line order, below the message. */
export function notesBlock(name: string, notes: readonly LineNote[]): string {
  const lines = byLine(notes).map((note) => `- ${rangeLabel(note)}: ${note.text}`)
  return [`Notes on ${name}:`, ...lines].join('\n')
}
