import fs from 'node:fs/promises'
import path from 'node:path'
import type { DreamRun } from '@seti/shared'
import { sensitiveKeys } from '../sensitive.js'
import { agentPathsById } from '../store/agent-roots.js'
import { DREAM_REASON } from '../store/memory-cleanups.js'
import { asText, memoryPath, readMemoryFile, sha256, writeMemoryFile } from './memory-files.js'
import { recordMemoryChanges } from './memory-revisions.js'
import { memoryChanges, snapshotMemory, type MemorySnapshot } from './memory-snapshot.js'
import { filterAdded } from './note-filter.js'
import { tripwire } from './tripwire.js'

/** What reading a memory folder after a dream allows: past the cap, so a breach is still recorded. */
const AFTER_LIMIT = { bytes: 4 * 1024 * 1024, files: 400 }

/** Where a running dream's memory before it began is kept, outside anything its sandbox shows. */
const keptFile = async (taskId: string, runId: number) =>
  path.join((await agentPathsById(taskId)).maintenance, `before-${String(runId)}.json`)

/** Keeps the snapshot a dream started from on disk, so a dream a restart cut is still recorded. */
export async function keepBefore(taskId: string, runId: number, before: MemorySnapshot): Promise<void> {
  const file = await keptFile(taskId, runId)
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  await fs.writeFile(file, JSON.stringify([...before]), { mode: 0o600 })
}

export async function forgetBefore(taskId: string, runId: number): Promise<void> {
  await fs.rm(await keptFile(taskId, runId), { force: true })
}

/** The snapshot a cut dream started from, or null when none was kept. */
export async function keptBefore(taskId: string, runId: number): Promise<MemorySnapshot | null> {
  try {
    const entries = JSON.parse(await fs.readFile(await keptFile(taskId, runId), 'utf8')) as [
      string,
      { text: string; sha256: string },
    ][]
    return new Map(entries)
  } catch {
    return null
  }
}

/** The index every session loads, which a dream may shorten but never remove. */
const INDEX = 'MEMORY.md'

/**
 * Removes the topic files a dream left empty, since its tools cannot delete; each removal is then
 * recorded like any change, with the text it had, so the user can put it back.
 */
async function removeEmptied(memory: string, before: MemorySnapshot): Promise<void> {
  for (const [name, was] of before) {
    const file = path.join(memory, name)
    const stat = await fs.lstat(file).catch(() => undefined)
    if (name !== INDEX && was.text.trim() !== '' && stat?.isFile() === true && stat.size < 64) {
      if ((await fs.readFile(file, 'utf8')).trim() === '') {
        await fs.rm(file)
      }
    }
  }
}

/**
 * Rewrites or drops each line the dream added that holds a contact, a secret or a credential path
 * memory did not hold before, in the file and in the snapshot, before anything records it. Each
 * changed file is read again, so a change made since the snapshot is filtered too.
 */
async function filterAfter(
  memory: string,
  before: MemorySnapshot,
  after: MemorySnapshot,
): Promise<{ files: MemorySnapshot; filtered: number }> {
  const known = new Set([...before.values()].flatMap((file) => [...sensitiveKeys(file.text)]))
  const files = new Map(after)
  let filtered = 0
  for (const change of memoryChanges(before, after)) {
    const file = change.after === null ? null : await memoryPath(memory, change.file)
    const bytes = file === null ? null : await readMemoryFile(file)
    const now = bytes === null ? null : asText(bytes)
    if (file !== null && now !== null) {
      const out = filterAdded(change.before?.text ?? '', now, known)
      if (out.filtered > 0) {
        await writeMemoryFile(file, out.text)
      }
      files.set(change.file, { text: out.text, sha256: sha256(out.text) })
      filtered += out.filtered
    }
  }
  return { files, filtered }
}

/** What reading memory after a dream found: files changed, found lines, and lines filtered. */
export interface After {
  changes: number
  found: string[]
  filtered: number
}

/**
 * Reads the memory folder after a dream, removes the topic files it emptied, filters the lines it
 * added, records each changed file as a revision, and returns how many changed, the lines Seti
 * adds to the report's found list, and how many lines the filter rewrote or dropped.
 */
export async function recordAfter(
  taskId: string,
  run: Pick<DreamRun, 'night'>,
  memory: string,
  before: MemorySnapshot,
): Promise<After> {
  await removeEmptied(memory, before)
  const read = await snapshotMemory(memory, AFTER_LIMIT)
  if (!read.ok) {
    const found = [`Seti: ${read.reason} Its changes were not recorded; check the folder by hand.`]
    return { changes: 0, found, filtered: 0 }
  }
  const { files, filtered } = await filterAfter(memory, before, read.files)
  const recorded = await recordMemoryChanges(taskId, `${DREAM_REASON}${run.night}`, before, files)
  const found = memoryChanges(before, files).flatMap((change) =>
    tripwire(change.file, change.before?.text ?? '', change.after?.text ?? ''),
  )
  return { changes: recorded.length, found, filtered }
}
