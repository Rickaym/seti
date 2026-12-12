import type { ChangeHunk, ChangeLine } from '@seti/shared'

/** Which numbering a noted line uses: the old file's for a removed line, else the new file's. */
type NoteSide = 'old' | 'new'

export interface LineAnchor {
  side: NoteSide
  line: number
}

/** A note the user wrote on a line, or a run of lines, of a file the agent changed. */
export interface LineNote {
  id: string
  /** The repository's id in the changes list, and its folder as the agent names it. */
  clone: string
  root: string
  /** The file's path inside the repository. */
  path: string
  from: LineAnchor
  to: LineAnchor
  /** The first noted line's text when the note was written. */
  quote: string
  text: string
  /** The line no longer reads as quoted, or its file left the diff. */
  changed: boolean
}

/** The notes not sent yet, with an optional comment on the whole review. */
export interface ReviewDraft {
  notes: LineNote[]
  comment: string
}

/** The longest quoted line a message carries; the rest is cut. */
export const QUOTE_MAX = 120
/** The most characters one note or the overall comment holds. */
export const NOTE_MAX = 1000
export const COMMENT_MAX = 2000

/** Where a line of a hunk sits in the old or new file. */
export function anchorOf(line: ChangeLine): LineAnchor | null {
  const number = line.kind === 'del' ? line.old : line.new
  return number === null ? null : { side: line.kind === 'del' ? 'old' : 'new', line: number }
}

const sameAnchor = (a: LineAnchor, b: LineAnchor) => a.side === b.side && a.line === b.line

const anchorWords = (anchor: LineAnchor) => `${anchor.side === 'old' ? 'removed line' : 'line'} ${String(anchor.line)}`

/** "Line 7", "Lines 7-9", "Removed line 4" or "Removed line 4 to line 6". */
export function rangeLabel(from: LineAnchor, to: LineAnchor): string {
  if (sameAnchor(from, to)) {
    const words = anchorWords(from)
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
  if (from.side === to.side) {
    return `${from.side === 'old' ? 'Removed lines' : 'Lines'} ${String(from.line)}-${String(to.line)}`
  }
  const start = anchorWords(from)
  return `${start.charAt(0).toUpperCase() + start.slice(1)} to ${anchorWords(to)}`
}

/** A line's text as the message quotes it: trimmed, cut to QUOTE_MAX, never empty. */
export function quoteLine(text: string): string {
  const trimmed = text.trim()
  if (trimmed === '') {
    return '(empty line)'
  }
  return trimmed.length > QUOTE_MAX ? `${trimmed.slice(0, QUOTE_MAX - 3).trimEnd()}...` : trimmed
}

/** Where a range sits in a hunk: the hunk's index and its first and last line's indexes. */
export interface NotePlace {
  hunk: number
  from: number
  to: number
}

const indexOf = (hunk: ChangeHunk, anchor: LineAnchor) =>
  hunk.lines.findIndex((line) => {
    const at = anchorOf(line)
    return at !== null && sameAnchor(at, anchor)
  })

/** Where a note's lines are in the diff now; null once its first line no longer reads as quoted. */
export function placeNote(
  note: Pick<LineNote, 'from' | 'to' | 'quote'>,
  hunks: readonly ChangeHunk[],
): NotePlace | null {
  for (const [at, hunk] of hunks.entries()) {
    const from = indexOf(hunk, note.from)
    if (from !== -1) {
      const to = indexOf(hunk, note.to)
      return hunk.lines[from]?.text === note.quote && to >= from ? { hunk: at, from, to } : null
    }
  }
  return null
}

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

const indent = (text: string) =>
  text
    .split('\n')
    .map((line) => (line.trim() === '' ? '' : `  ${line.trimEnd()}`))
    .join('\n')

function noteBlock(note: LineNote): string {
  const label = rangeLabel(note.from, note.to)
  return [
    `- ${label}${note.changed ? ', which has changed since this note' : ''}`,
    `  > ${quoteLine(note.quote)}`,
    indent(note.text.trim()),
  ].join('\n')
}

/** The notes by file, files in path order and notes in line order. */
function byFile(notes: readonly LineNote[]): LineNote[][] {
  const files = new Map<string, LineNote[]>()
  const order = (a: LineNote, b: LineNote) => {
    const root = a.root.localeCompare(b.root)
    const file = root === 0 ? a.path.localeCompare(b.path) : root
    if (file !== 0) {
      return file
    }
    return a.from.line === b.from.line ? b.from.side.localeCompare(a.from.side) : a.from.line - b.from.line
  }
  const sorted = notes.toSorted(order)
  for (const note of sorted) {
    const key = `${note.root}\n${note.path}`
    files.set(key, [...(files.get(key) ?? []), note])
  }
  return [...files.values()]
}

/**
 * The review as one plain message: a lead line, the overall comment, then each file's path with
 * its notes, each naming its line or range, quoting the line and giving the note.
 * Null when there is nothing to send.
 */
export function composeReview(draft: ReviewDraft): string | null {
  const notes = draft.notes.filter((note) => note.text.trim() !== '')
  if (notes.length === 0) {
    return null
  }
  const files = byFile(notes)
  const roots = new Set(notes.map((note) => note.root))
  const [root] = roots
  const where = roots.size === 1 && root !== undefined ? ` in ${root}` : ''
  const parts = [`Notes on your changes${where}: ${plural(notes.length, 'note')} on ${plural(files.length, 'file')}.`]
  const comment = draft.comment.trim()
  if (comment !== '') {
    parts.push(comment)
  }
  for (const file of files) {
    const [first] = file
    if (first !== undefined) {
      const heading = roots.size === 1 ? first.path : `${first.root}/${first.path}`
      parts.push([heading, ...file.map(noteBlock)].join('\n'))
    }
  }
  return parts.join('\n\n')
}
