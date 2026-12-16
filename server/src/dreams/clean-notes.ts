import { memoryFileId, type NoteCleanupResult, type Revision, type RevisionState, type Task } from '@seti/shared'
import { audit } from '../audit.js'
import { tasks } from '../db.js'
import { refuseAgent } from '../ea-guard.js'
import { errorText } from '../error-text.js'
import { bySystem, recordRevision } from '../revisions.js'
import { dreamsOf } from '../runtimes/capabilities.js'
import { sensitiveKeys, type SensitiveSpan } from '../sensitive.js'
import { dreamRuns } from '../store/dreams.js'
import { DREAM_REASON, memoryCleanups } from '../store/memory-cleanups.js'
import { revisions } from '../store/revisions.js'
import { atWork } from './busy.js'
import { cleaning, dreaming } from './claims.js'
import { memoryFileState, memoryPath, memoryState, readMemoryFile, sha256, writeMemoryFile } from './memory-files.js'
import { snapshotMemory, type MemorySnapshot } from './memory-snapshot.js'
import { filterLines, scrubValues } from './note-filter.js'

/** Why each revision of the clean-up was made, as its revision and Undo show it. */
export const CLEANUP_REASON = 'clean-up of dream-written notes'

/** The memory revisions of an agent the clean-up reads, and the memory it reads past the cap. */
const HISTORY = 2000
const READ_LIMIT = { bytes: 4 * 1024 * 1024, files: 400 }
/** The most revision ids the audit names for the history the clean-up scrubbed. */
const AUDIT_IDS = 100

function textOf(state: unknown): string {
  const parsed = memoryFileState.safeParse(state)
  return parsed.success && parsed.data.deleted !== true ? parsed.data.text : ''
}

const byDream = (revision: Revision) => revision.actor === 'system' && (revision.reason ?? '').startsWith(DREAM_REASON)

/** Revisions recorded together, such as one dream's change to several files, oldest first. */
function steps(history: readonly Revision[]): Revision[][] {
  const out: Revision[][] = []
  for (const revision of history) {
    const last = out.at(-1)
    const first = last?.[0]
    if (last !== undefined && first?.actor === revision.actor && first.reason === revision.reason) {
      last.push(revision)
    } else {
      out.push([revision])
    }
  }
  return out
}

/** Who brought each sensitive value in: the agent's or the user's own, or a dream's. */
class Origins {
  readonly own = new Set<string>()
  readonly dream = new Set<string>()

  /** Values an earlier text held are the agent's or the user's, unless a dream added them first. */
  held(keys: ReadonlySet<string>): void {
    for (const key of keys) {
      if (!this.dream.has(key)) {
        this.own.add(key)
      }
    }
  }

  /** Values a revision added that its step did not hold before, by whoever made it. */
  added(revision: Revision, before: ReadonlySet<string>): void {
    const into = byDream(revision) ? this.dream : this.own
    for (const key of sensitiveKeys(textOf(revision.after))) {
      if (!before.has(key)) {
        into.add(key)
      }
    }
  }
}

/**
 * The sensitive values dreams brought into the agent's memory, from all its memory revisions
 * oldest first, across files. A value is the agent's or the user's when an earlier text held it
 * before any dream added it, or when a change not by a dream added it at any time; it is a
 * dream's only when a dream added it and nothing else ever did. One dream's changes to several
 * files count as one step, so a value it moved from one file to another stays the agent's.
 */
function dreamValues(history: readonly Revision[]): Set<string> {
  const origins = new Origins()
  for (const step of steps(history)) {
    const before = new Set(step.flatMap((revision) => [...sensitiveKeys(textOf(revision.before))]))
    origins.held(before)
    for (const revision of step) {
      origins.added(revision, before)
    }
  }
  return new Set([...origins.dream].filter((key) => !origins.own.has(key)))
}

/** Values in the files as they are now that no revision recorded, which the agent wrote since. */
function unrecorded(taskId: string, history: readonly Revision[], files: MemorySnapshot): Set<string> {
  const last = new Map(history.map((revision) => [revision.object_id, textOf(revision.after)]))
  const out = new Set<string>()
  for (const [name, file] of files) {
    const recorded = sensitiveKeys(last.get(memoryFileId(taskId, name)) ?? '')
    for (const key of sensitiveKeys(file.text)) {
      if (!recorded.has(key)) {
        out.add(key)
      }
    }
  }
  return out
}

/** What the clean-up did in one agent's memory so far, kept as it goes. */
class TaskCleanup {
  cleaned = 0
  own = 0
  files = 0
  /** Revisions of the files it changed that keep a line Undo can put back. */
  readonly revisions: number[] = []
  /** Earlier revisions to rewrite without the dream's values, all at once when the run ends. */
  readonly scrubs: Scrub[] = []

  counted(own: number): void {
    this.own += own
  }

  changed(revision: number | null, lines: number): void {
    this.files += 1
    this.cleaned += lines
    if (revision !== null) {
      this.revisions.push(revision)
    }
  }
}

interface Scrub {
  id: number
  before: RevisionState | null
  after: RevisionState | null
}

interface Change {
  name: string
  /** The file as read, by its hash, which it must still be when written. */
  sha256: string
  text: string
  /** The text the revision keeps as the file before, with the values already named. */
  earlier: string
  /** The sensitive lines the change names or drops. */
  lines: number
}

/**
 * Writes a file's cleaned text while it is still as read; false when it changed since. The
 * revision keeps the earlier text with the values out, so its Undo puts back dropped lines only;
 * a file where the clean-up only named values gets none, since there is nothing to put back.
 */
async function rewrite(task: Task, memory: string, file: Change): Promise<{ revision: number | null } | false> {
  const at = await memoryPath(memory, file.name)
  const now = at === null ? null : await readMemoryFile(at)
  if (at === null || now === null || sha256(now) !== file.sha256) {
    return false
  }
  await writeMemoryFile(at, file.text)
  const ref = { object_type: 'memory_file', object_id: memoryFileId(task.id, file.name) } as const
  const source = bySystem(task.id, CLEANUP_REASON)
  return { revision: await recordRevision(source, ref, memoryState(file.earlier), memoryState(file.text)) }
}

/** A revision's kept text with the dream's values out, flagged as Seti keeping it redacted. */
function scrubState(state: RevisionState | null, fresh: (one: SensitiveSpan) => boolean): RevisionState | null {
  const parsed = memoryFileState.safeParse(state)
  if (!parsed.success || parsed.data.deleted === true) {
    return state
  }
  const text = scrubValues(parsed.data.text, fresh)
  return text === parsed.data.text ? state : { text, sha256: parsed.data.sha256, redacted: true }
}

/** Every revision that kept a dream's value, rewritten without it so no Undo brings one back. */
function scrubsOf(history: readonly Revision[], fresh: (one: SensitiveSpan) => boolean): Scrub[] {
  return history.flatMap((revision) => {
    const before = scrubState(revision.before, fresh)
    const after = scrubState(revision.after, fresh)
    return before === revision.before && after === revision.after ? [] : [{ id: revision.id, before, after }]
  })
}

/**
 * Takes each value dreams brought into the agent's memory out of its notes and out of its memory
 * history: a line is rewritten with the value named, or dropped when it means nothing without it,
 * one revision per file it changes. The agent's and the user's own values stay and are counted.
 * What it did is in `result` as it goes, so a failure partway still reports it.
 */
async function cleanNotes(task: Task, result: TaskCleanup): Promise<void> {
  const memory = dreamsOf(task.runtime)?.memory(task.cwd) ?? null
  const history = (await revisions.forTask('memory_file', task.id, HISTORY)).toReversed()
  if (memory === null || !history.some(byDream)) {
    return
  }
  const read = await snapshotMemory(memory, READ_LIMIT)
  if (!read.ok) {
    throw new Error(read.reason)
  }
  const dream = dreamValues(history)
  for (const key of unrecorded(task.id, history, read.files)) {
    dream.delete(key)
  }
  const fresh = (one: SensitiveSpan) => dream.has(one.key)
  const changes: Change[] = []
  for (const [name, file] of read.files) {
    const out = filterLines(file.text, () => true, fresh)
    result.counted(out.kept)
    if (out.filtered > 0) {
      changes.push({
        name,
        sha256: file.sha256,
        text: out.text,
        earlier: scrubValues(file.text, fresh),
        lines: out.filtered,
      })
    }
  }
  if (changes.length > 0) {
    await begin(task, result, changes)
  }
  for (const change of changes) {
    const written = await rewrite(task, memory, change)
    if (written !== false) {
      result.changed(written.revision, change.lines)
    }
  }
  result.scrubs.push(...scrubsOf(history, fresh))
}

/**
 * Records and audits that the run is about to change notes, before it writes any, so a crash
 * partway leaves no write without an audit and the clean-up waiting for the next Clean notes.
 */
async function begin(task: Task, result: TaskCleanup, changes: readonly Change[]): Promise<void> {
  const lines = changes.reduce((sum, change) => sum + change.lines, 0)
  const row = { task_id: task.id, cleaned: 0, own: result.own, revisions: [], complete: false }
  await audit.recordWith(
    async (tx) => memoryCleanups.record(row, tx),
    () => ({
      actor: 'user',
      kind: 'dream.notes_cleaning',
      subject_type: 'task',
      subject_id: task.id,
      summary: `Started removing ${String(lines)} sensitive lines from dream-written notes of ${task.title}`,
      detail: { lines, files: changes.length },
    }),
  )
}

/** The audit of one run of an agent's clean-up: counts and revision ids, never text. */
function cleanupEvent(task: Task, result: TaskCleanup, failed: boolean): Parameters<typeof audit.record>[0] {
  const scrubbed = failed ? [] : result.scrubs.map((one) => String(one.id))
  const summary = `Removed ${String(result.cleaned)} sensitive lines from dream-written notes of ${task.title}`
  return {
    actor: 'user',
    kind: 'dream.notes_cleaned',
    subject_type: 'task',
    subject_id: task.id,
    summary: failed ? `${summary}, then stopped on an error` : summary,
    detail: {
      cleaned: result.cleaned,
      own: result.own,
      files: result.files,
      revisions: result.revisions.map(String),
      scrubbed: scrubbed.length,
      scrubbed_revisions: scrubbed.slice(0, AUDIT_IDS),
      ...(failed ? { complete: false } : {}),
    },
  }
}

/**
 * Ends a run: the history scrub, the clean-up's record and its audit land in one transaction,
 * so no crash leaves history half scrubbed, where a value held later would pass as the user's.
 * A failed run scrubs nothing and is recorded as unfinished; the next Clean notes runs it again.
 */
async function settle(task: Task, result: TaskCleanup, failed: boolean): Promise<void> {
  const row = { task_id: task.id, cleaned: result.cleaned, own: result.own, revisions: result.revisions }
  const did = result.files + result.own + (failed ? 0 : result.scrubs.length) > 0
  await audit.recordWith(
    async (tx) => {
      for (const one of failed ? [] : result.scrubs) {
        await revisions.rewriteStates(one.id, one.before, one.after, tx)
      }
      await memoryCleanups.record({ ...row, complete: !failed }, tx)
    },
    () => (did ? cleanupEvent(task, result, failed) : null),
  )
}

/** One agent's clean-up, recorded and audited with what it did even when it fails partway. */
async function cleanAgent(task: Task): Promise<TaskCleanup> {
  const result = new TaskCleanup()
  try {
    await cleanNotes(task, result)
    await settle(task, result, false)
  } catch (e) {
    await settle(task, result, true)
    throw e
  }
  return result
}

/** Claims an agent for its clean-up unless a dream holds it; checked and claimed in one step. */
function claim(taskId: string): boolean {
  if (dreaming.has(taskId) || cleaning.has(taskId)) {
    return false
  }
  cleaning.add(taskId)
  return true
}

/** One agent's clean-up when it is free, or null when it waits or failed. */
async function cleanIfFree(id: string): Promise<TaskCleanup | null> {
  const task = await tasks.get(id)
  if (task === undefined || (await atWork(id)) !== null || (await dreamRuns.running(id)) !== undefined) {
    return null
  }
  if (!claim(id)) {
    return null
  }
  try {
    return (await memoryCleanups.done(id)) ? null : await cleanAgent(task)
  } catch (e) {
    process.stderr.write(`dreams: the note clean-up of agent ${id.slice(0, 8)} failed: ${errorText(e)}\n`)
    return null
  } finally {
    cleaning.delete(id)
  }
}

async function cleanAll(): Promise<NoteCleanupResult> {
  const result: NoteCleanupResult = { agents: 0, cleaned: 0, own: 0, left: 0 }
  for (const id of await memoryCleanups.pending()) {
    const done = await cleanIfFree(id)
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

let running: Promise<NoteCleanupResult> | null = null

/**
 * Clean notes, by the user or the EA after the user's yes: the clean-up of every agent still
 * waiting for it, except those at work or dreaming, which wait for the next press. A press while
 * one runs gets that run's result rather than starting a second.
 */
export async function cleanAllNotes(): Promise<NoteCleanupResult> {
  refuseAgent('clean dream-written notes')
  running ??= cleanAll().finally(() => {
    running = null
  })
  return running
}
