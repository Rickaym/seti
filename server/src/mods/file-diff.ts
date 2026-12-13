import { createHash } from 'node:crypto'
import {
  foldUnchanged,
  lineDiff,
  MOD_DIFF_LIMITS,
  type DiffLine,
  type DiffRow,
  type ModFileDiff,
  type ModUpdateFile,
} from '@seti/shared'
import { markHidden } from '../policy/plain-message.js'
import { textOf } from './package/files.js'

/** The files `after` adds, removes or changes against `before`, sorted by path; sizes only. */
export function changedFiles(before: ReadonlyMap<string, Buffer>, after: ReadonlyMap<string, Buffer>): ModUpdateFile[] {
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => a.localeCompare(b))
  return paths.flatMap((path) => {
    const old = before.get(path)
    const next = after.get(path)
    return old !== undefined && next !== undefined && old.equals(next)
      ? []
      : [{ path, before: old?.length ?? null, after: next?.length ?? null }]
  })
}

const sha256 = (bytes: Buffer | undefined) =>
  bytes === undefined ? null : createHash('sha256').update(bytes).digest('hex')

/** A file's text, empty when absent, or null when it is not UTF-8 text with no NUL byte. */
function textSide(bytes: Buffer | undefined): string | null {
  if (bytes === undefined) {
    return ''
  }
  return bytes.includes(0) ? null : textOf(bytes)
}

/** Cuts text into pieces of at most `size` UTF-16 units, never between the halves of a pair. */
function pieces(text: string, size: number): string[] {
  const out: string[] = []
  let start = 0
  while (start < text.length) {
    let end = Math.min(start + size, text.length)
    const last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) {
      end -= 1
    }
    out.push(text.slice(start, end))
    start = end
  }
  return out
}

/** A line as rows: as it is when short, else broken after each ; { or } and then by length. */
function rowsOf(line: string): string[] {
  const max = MOD_DIFF_LIMITS.lineChars
  return line.length <= max ? [line] : line.split(/(?<=[;{}])/).flatMap((part) => pieces(part, max))
}

function linesOf(text: string): { lines: string[]; broken: boolean } {
  const raw = text.split(/\r?\n/)
  if (raw.at(-1) === '') {
    raw.pop()
  }
  const lines = raw.flatMap(rowsOf)
  return { lines, broken: lines.length !== raw.length }
}

function diffLines(before: string[], after: string[]): DiffLine[] {
  if (before.length === 0 || after.length === 0) {
    return [
      ...before.map((text) => ({ kind: 'del' as const, text })),
      ...after.map((text) => ({ kind: 'add' as const, text })),
    ]
  }
  return lineDiff(before.join('\n'), after.join('\n'))
}

const changedBytes = (rows: readonly DiffRow[]) =>
  rows.reduce((sum, row) => (row.kind === 'add' || row.kind === 'del' ? sum + Buffer.byteLength(row.text) + 1 : sum), 0)

const sentBytes = (rows: readonly DiffRow[]) =>
  rows.reduce((sum, row) => sum + (row.kind === 'skip' ? 16 : Buffer.byteLength(row.text) + 16), 0)

/**
 * A unified diff of one file between two stored versions, as text only: hidden characters are
 * marked, long lines broken, and a diff over the limits or of a binary file reported, not sent.
 */
export function fileDiff(path: string, before: Buffer | undefined, after: Buffer | undefined): ModFileDiff {
  const sizes = { path, before: before?.length ?? null, after: after?.length ?? null }
  const oldText = textSide(before)
  const newText = textSide(after)
  if (oldText === null || newText === null) {
    return { ...sizes, kind: 'binary', before_sha256: sha256(before), after_sha256: sha256(after) }
  }
  const old = markHidden(oldText)
  const next = markHidden(newText)
  const a = linesOf(old.text)
  const b = linesOf(next.text)
  const rows = foldUnchanged(diffLines(a.lines, b.lines), MOD_DIFF_LIMITS.context)
  if (rows.length > MOD_DIFF_LIMITS.rows || sentBytes(rows) > MOD_DIFF_LIMITS.bytes) {
    return { ...sizes, kind: 'too_large', changed_bytes: changedBytes(rows) }
  }
  const hidden = after === undefined ? old.hidden : next.hidden
  return { ...sizes, kind: 'text', rows, hidden, broken: a.broken || b.broken }
}
