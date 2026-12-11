import { CHANGES_FILES_MAX, type ChangedFile, type ChangeStatus, type CloneChanges } from '@seti/shared'
import { keptFromReader } from '../ea-files.js'
import { locate, type FileContext, type Located } from '../task-files.js'
import { cloneRefs, compareFrom, pickBase, type Clone } from './clones.js'
import { readNewFile, textLines } from './new-file.js'

/** Bytes of new files read in one list to count their lines; past it their counts stay unknown. */
const COUNT_BUDGET_BYTES = 16 * 1024 * 1024

/** A changed path checked as the Files view checks it, or null where Files refuses it. */
export function locateChange(files: FileContext, clone: Clone, rel: string): Located | null {
  if (keptFromReader(rel)) {
    return null
  }
  try {
    return locate(files, clone.root.id, clone.sub === '' ? rel : `${clone.sub}/${rel}`, {
      dotfiles: true,
      missing: true,
    })
  } catch {
    return null
  }
}

const STATUS: Record<string, ChangeStatus> = { A: 'added', C: 'added', D: 'deleted', R: 'renamed' }

interface Listed {
  status: ChangeStatus
  old_path: string | null
}

/** `git diff --name-status -z`: a status, then the path, or the old and new paths of a rename. */
export function parseNameStatus(out: string): Map<string, Listed> {
  const parts = out.split('\0')
  const listed = new Map<string, Listed>()
  for (let i = 0; i < parts.length;) {
    const letter = (parts[i++] ?? '').charAt(0)
    if (letter === '') {
      continue
    }
    const paired = letter === 'R' || letter === 'C'
    const old = paired ? (parts[i++] ?? '') : null
    const file = parts[i++] ?? ''
    listed.set(file, { status: STATUS[letter] ?? 'modified', old_path: letter === 'R' ? old : null })
  }
  return listed
}

const count = (text: string) => (text === '-' ? null : Number(text))

/** `git diff --numstat -z`: added, removed and the path, or an empty path then the old and new. */
export function parseNumstat(out: string): Map<string, { added: number | null; removed: number | null }> {
  const parts = out.split('\0')
  const counts = new Map<string, { added: number | null; removed: number | null }>()
  for (let i = 0; i < parts.length;) {
    const [added = '', removed = '', ...rest] = (parts[i++] ?? '').split('\t')
    if (added === '') {
      continue
    }
    let file = rest.join('\t')
    if (file === '') {
      i += 1
      file = parts[i++] ?? ''
    }
    counts.set(file, { added: count(added), removed: count(removed) })
  }
  return counts
}

/** Counts new files' lines until COUNT_BUDGET_BYTES of them were read; then null. */
function lineCounter(): (at: Located) => number | null {
  let left = COUNT_BUDGET_BYTES
  return (at) => {
    if (at.real === null || left <= 0) {
      return null
    }
    try {
      const read = readNewFile(at.real)
      if (read.text === null) {
        return null
      }
      left -= read.text.length
      return textLines(read.text).length
    } catch {
      return null
    }
  }
}

const byPath = (a: string, b: string) => a.localeCompare(b, 'en')

async function trackedChanges(clone: Clone, from: string): Promise<ChangedFile[]> {
  const [names, numbers] = await Promise.all([
    clone.git('diff', '--no-color', '--name-status', '-z', '-M', from, '--'),
    clone.git('diff', '--no-color', '--numstat', '-z', '-M', from, '--'),
  ])
  const counts = parseNumstat(numbers)
  return [...parseNameStatus(names)].map(([file, { status, old_path }]) => ({
    path: file,
    old_path,
    status,
    added: counts.get(file)?.added ?? null,
    removed: counts.get(file)?.removed ?? null,
  }))
}

/** What one clone changed against a base: tracked changes since the merge base, and new files. */
export async function cloneChanges(files: FileContext, clone: Clone, asked: string | undefined): Promise<CloneChanges> {
  const refs = await cloneRefs(clone.git)
  const base = pickBase(refs, asked, clone.label)
  const from = await compareFrom(clone.git, refs, base)
  const [tracked, untracked] = await Promise.all([
    trackedChanges(clone, from),
    clone.git('ls-files', '--others', '--exclude-standard', '-z'),
  ])
  const lines = lineCounter()
  const fresh = untracked
    .split('\0')
    .filter((file) => file !== '')
    .toSorted(byPath)
    .slice(0, CHANGES_FILES_MAX + 1)
    .flatMap((file): ChangedFile[] => {
      const at = locateChange(files, clone, file)
      return at === null ? [] : [{ path: file, old_path: null, status: 'added', added: lines(at), removed: 0 }]
    })
  const shown = tracked.filter((file) => locateChange(files, clone, file.path) !== null)
  const all = [...shown, ...fresh].toSorted((a, b) => byPath(a.path, b.path))
  const kept = all.slice(0, CHANGES_FILES_MAX)
  return {
    clone: clone.id,
    branch: refs.branch,
    base,
    bases: refs.bases,
    files: kept,
    added: kept.reduce((sum, file) => sum + (file.added ?? 0), 0),
    removed: kept.reduce((sum, file) => sum + (file.removed ?? 0), 0),
    truncated: all.length > CHANGES_FILES_MAX,
  }
}
