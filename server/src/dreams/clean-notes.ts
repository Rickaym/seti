import { memoryFileId, memoryFileOf, type NoteCleanupResult, type Revision, type Task } from '@seti/shared'
import { audit } from '../audit.js'
import { tasks } from '../db.js'
import { refuseAgent } from '../ea-guard.js'
import { errorText } from '../error-text.js'
import { bySystem, recordRevision } from '../revisions.js'
import { dreamsOf } from '../runtimes/capabilities.js'
import { dreamRuns } from '../store/dreams.js'
import { DREAM_REASON, memoryCleanups } from '../store/memory-cleanups.js'
import { revisions } from '../store/revisions.js'
import { atWork } from './busy.js'
import { memoryFileState, memoryPath, memoryState, readMemoryFile, sha256, writeMemoryFile } from './memory-files.js'
import { snapshotMemory } from './memory-snapshot.js'
import { filterLines } from './note-filter.js'

/** Why each revision of the clean-up was made, as its revision and Undo show it. */
export const CLEANUP_REASON = 'clean-up of dream-written notes'

/** The memory revisions of an agent the clean-up reads, and the memory it reads past the cap. */
const HISTORY = 2000
const READ_LIMIT = { bytes: 4 * 1024 * 1024, files: 400 }

function textOf(state: unknown): string {
  const parsed = memoryFileState.safeParse(state)
  return parsed.success && parsed.data.deleted !== true ? parsed.data.text : ''
}

const byDream = (revision: Revision) => revision.actor === 'system' && (revision.reason ?? '').startsWith(DREAM_REASON)

/**
 * The lines of one memory file a dream wrote, from its revisions oldest first. A line belongs to
 * whoever first put it there: a line already in a revision's earlier text is the agent's or the
 * user's, and one a revision added is the dream's only when that revision was a dream's.
 */
function dreamWritten(history: readonly Revision[]): Set<string> {
  const origin = new Map<string, boolean>()
  for (const revision of history) {
    const before = textOf(revision.before).split('\n')
    for (const line of before) {
      if (!origin.has(line)) {
        origin.set(line, false)
      }
    }
    for (const line of textOf(revision.after).split('\n')) {
      if (!origin.has(line)) {
        origin.set(line, byDream(revision))
      }
    }
  }
  return new Set([...origin].flatMap(([line, dream]) => (dream ? [line] : [])))
}

/** The agent's memory revisions by file, each file's oldest first. */
async function historyByFile(taskId: string): Promise<Map<string, Revision[]>> {
  const files = new Map<string, Revision[]>()
  for (const revision of (await revisions.forTask('memory_file', taskId, HISTORY)).toReversed()) {
    const file = memoryFileOf(revision.object_id)?.file
    if (file !== undefined) {
      files.set(file, [...(files.get(file) ?? []), revision])
    }
  }
  return files
}

/** What the clean-up did in one agent's memory. */
export interface TaskCleanup {
  cleaned: number
  own: number
  revisions: number[]
}

interface FileText {
  name: string
  text: string
  sha256: string
}

/** Writes a file's cleaned text while it is still as read, and records it as one revision. */
async function rewrite(task: Task, memory: string, file: FileText, text: string): Promise<number | null> {
  const at = await memoryPath(memory, file.name)
  const now = at === null ? null : await readMemoryFile(at)
  if (at === null || now === null || sha256(now) !== file.sha256) {
    return null
  }
  await writeMemoryFile(at, text)
  const ref = { object_type: 'memory_file', object_id: memoryFileId(task.id, file.name) } as const
  return recordRevision(bySystem(task.id, CLEANUP_REASON), ref, memoryState(file.text), memoryState(text))
}

/**
 * Rewrites or removes each line of the agent's memory that a dream wrote and that holds a
 * contact, a secret or a credential path, one revision per file it changes; the agent's and the
 * user's own such lines stay and are only counted. An agent no dream changed has nothing to
 * clean. Running it again finds nothing more to do.
 */
export async function cleanNotes(task: Task): Promise<TaskCleanup> {
  const result: TaskCleanup = { cleaned: 0, own: 0, revisions: [] }
  const memory = dreamsOf(task.runtime)?.memory(task.cwd) ?? null
  const history = await historyByFile(task.id)
  if (memory === null || ![...history.values()].some((changes) => changes.some(byDream))) {
    return result
  }
  const read = await snapshotMemory(memory, READ_LIMIT)
  if (!read.ok) {
    throw new Error(read.reason)
  }
  for (const [name, file] of read.files) {
    const dream = dreamWritten(history.get(name) ?? [])
    const out = filterLines(file.text, (line) => dream.has(line))
    result.own += out.kept
    const revision = out.filtered === 0 ? null : await rewrite(task, memory, { name, ...file }, out.text)
    if (revision !== null) {
      result.revisions.push(revision)
      result.cleaned += out.filtered
    }
  }
  return result
}

/** The clean-up of one agent unless it had one, recorded and audited with counts, never text. */
async function cleanNotesOnce(task: Task, actor: 'user' | 'system'): Promise<TaskCleanup | null> {
  if (await memoryCleanups.has(task.id)) {
    return null
  }
  const result = await cleanNotes(task)
  const recorded = await audit.recordWith(
    async (tx) => memoryCleanups.record({ task_id: task.id, ...result }, tx),
    (fresh) =>
      fresh && result.cleaned + result.own > 0
        ? {
            actor,
            kind: 'dream.notes_cleaned',
            subject_type: 'task',
            subject_id: task.id,
            summary: `Removed ${String(result.cleaned)} sensitive lines from dream-written notes of ${task.title}`,
            detail: {
              cleaned: result.cleaned,
              own: result.own,
              files: result.revisions.length,
              revisions: result.revisions.map(String),
            },
          }
        : null,
  )
  return recorded ? result : null
}

/** The clean-up at an agent's dream window, before its dream reads memory; a failure waits. */
export async function cleanNotesAtDream(task: Task): Promise<void> {
  await cleanNotesOnce(task, 'system').catch((e: unknown) => {
    process.stderr.write(`dreams: the note clean-up of agent ${task.id.slice(0, 8)} failed: ${errorText(e)}\n`)
  })
}

/**
 * Clean notes, by the user or the EA after the user's yes: the clean-up of every agent still
 * waiting for it, except those at work or dreaming, which wait for their dream window.
 */
export async function cleanAllNotes(): Promise<NoteCleanupResult> {
  refuseAgent('clean dream-written notes')
  const result: NoteCleanupResult = { agents: 0, cleaned: 0, own: 0, left: 0 }
  for (const id of await memoryCleanups.pending()) {
    const task = await tasks.get(id)
    const busy = task === undefined || (await atWork(id)) !== null || (await dreamRuns.running(id)) !== undefined
    const done = busy ? null : await cleanNotesOnce(task, 'user').catch(() => null)
    if (done === null) {
      result.left += 1
    } else {
      result.agents += 1
      result.cleaned += done.cleaned
      result.own += done.own
    }
  }
  return result
}
