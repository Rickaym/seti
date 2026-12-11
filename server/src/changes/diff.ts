import path from 'node:path'
import {
  CHANGE_DIFF_BYTES_MAX,
  CHANGE_DIFF_LINES_MAX,
  type ChangeHunk,
  type ChangeStatus,
  type FileChange,
  type FileChangeQuery,
} from '@seti/shared'
import { refuseDelegateSecretFile, textForReader } from '../ea-files.js'
import { HttpError } from '../http.js'
import { locate, type FileContext } from '../task-files.js'
import { cloneRefs, compareFrom, pickBase, type Clone } from './clones.js'
import { readNewFile, textLines } from './new-file.js'

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/** The status a diff's header lines give its file. */
function headerStatus(lines: readonly string[]): ChangeStatus {
  if (lines.some((line) => line.startsWith('new file mode'))) {
    return 'added'
  }
  if (lines.some((line) => line.startsWith('deleted file mode'))) {
    return 'deleted'
  }
  return lines.some((line) => line.startsWith('rename from')) ? 'renamed' : 'modified'
}

/** One file's `git diff` output as hunks of numbered lines. */
export function parseUnified(text: string, file: string): FileChange {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => line.startsWith('@@'))
  const header = start === -1 ? lines : lines.slice(0, start)
  const status = headerStatus(header)
  const binary = header.some((line) => /^Binary files .* differ$/.test(line))
  const hunks: ChangeHunk[] = []
  const at = { old: 0, new: 0 }
  for (const line of start === -1 ? [] : lines.slice(start)) {
    const range = HUNK.exec(line)
    const hunk = hunks.at(-1)
    if (range !== null) {
      at.old = Number(range[1])
      at.new = Number(range[2])
      hunks.push({ header: range[0], lines: [] })
    } else if (line.startsWith('+')) {
      hunk?.lines.push({ kind: 'add', old: null, new: at.new++, text: line.slice(1) })
    } else if (line.startsWith('-')) {
      hunk?.lines.push({ kind: 'del', old: at.old++, new: null, text: line.slice(1) })
    } else if (line.startsWith(' ') || line === '') {
      hunk?.lines.push({ kind: 'same', old: at.old++, new: at.new++, text: line.slice(1) })
    }
  }
  return { path: file, status, binary, too_large: false, hunks }
}

const tooLarge = (file: string, status: ChangeStatus): FileChange => ({
  path: file,
  status,
  binary: false,
  too_large: true,
  hunks: [],
})

/** A diff too long to show, by its bytes or its lines. */
const oversized = (text: string) =>
  Buffer.byteLength(text) > CHANGE_DIFF_BYTES_MAX || text.split('\n').length > CHANGE_DIFF_LINES_MAX

/** A file git does not track yet, as one hunk of added lines. */
function newFileChange(real: string | null, file: string): FileChange {
  if (real === null) {
    return { path: file, status: 'added', binary: false, too_large: false, hunks: [] }
  }
  const read = readNewFile(real)
  if (read.tooLarge || (read.text !== null && oversized(read.text))) {
    return tooLarge(file, 'added')
  }
  const lines = textLines(read.text ?? '')
  const hunk: ChangeHunk = {
    header: `@@ -0,0 +1,${String(lines.length)} @@`,
    lines: lines.map((text, i) => ({ kind: 'add', old: null, new: i + 1, text })),
  }
  return { path: file, status: 'added', binary: read.binary, too_large: false, hunks: lines.length === 0 ? [] : [hunk] }
}

const literal = (file: string) => `:(literal)${file}`

/** Whether git stopped because the diff outgrew what the server reads of a command. */
const outgrew = (error: unknown) => error instanceof RangeError || /maxBuffer/i.test(String(error))

/** Each changed line's text as its reader may read it: credentials redacted for delegates. */
function forReader(change: FileChange): FileChange {
  const hunks = change.hunks.map((hunk) => ({
    ...hunk,
    lines: hunk.lines.map((line) => ({ ...line, text: textForReader(line.text) })),
  }))
  return { ...change, hunks }
}

/**
 * One changed file's diff against the clone's base, checked first as the Files view checks the
 * path; bounded, so a diff past the limits says it is too large instead of showing.
 */
export async function fileChange(files: FileContext, clone: Clone, query: FileChangeQuery): Promise<FileChange> {
  const [file = '', ...before] = [query.path, ...(query.old_path === undefined ? [] : [query.old_path])].map((rel) =>
    checkedPath(files, clone, rel),
  )
  const real = locate(files, clone.root.id, inClone(clone, file), { dotfiles: true, missing: true }).real
  const refs = await cloneRefs(clone.git)
  const from = await compareFrom(clone.git, refs, pickBase(refs, query.base, clone.label))
  let text: string
  try {
    text = await clone.git('diff', '--no-color', '-M', '-U3', from, '--', ...[file, ...before].map(literal))
  } catch (error) {
    if (outgrew(error)) {
      return tooLarge(file, 'modified')
    }
    throw error
  }
  if (text === '') {
    const untracked = await clone.git('ls-files', '--others', '--exclude-standard', '-z', '--', literal(file))
    if (untracked === '') {
      throw new HttpError(404, `${file} has no changes against the base`)
    }
    return forReader(newFileChange(real, file))
  }
  if (oversized(text)) {
    return tooLarge(file, parseUnified(text.slice(0, 4096), file).status)
  }
  return forReader(parseUnified(text, file))
}

const inClone = (clone: Clone, rel: string) => (clone.sub === '' ? rel : `${clone.sub}/${rel}`)

/** A path inside the clone, refused as the Files view refuses it; returned normalized. */
function checkedPath(files: FileContext, clone: Clone, rel: string): string {
  const clean = path.posix.normalize(rel)
  if (path.posix.isAbsolute(clean) || clean === '..' || clean.startsWith('../')) {
    throw new HttpError(403, `${rel} leads outside its repository`)
  }
  refuseDelegateSecretFile(locate(files, clone.root.id, inClone(clone, clean), { dotfiles: true, missing: true }))
  return clean
}
