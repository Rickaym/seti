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
import { snapshotMemory } from './memory-snapshot.js'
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

/** What the clean-up did in one agent's memory so far, kept as it goes. */
class TaskCleanup {
  cleaned = 0
  own = 0
  files = 0
  /** Revisions of the files it changed that keep a line Undo can put back. */
  readonly revisions: number[] = []
  readonly scrubbed: number[] = []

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

interface Rewrite {
  name: string
  /** The file as read, by its hash, which it must still be when written. */
  sha256: string
  text: string
  /** The text the revision keeps as the file before, with the values already named. */
  earlier: string
}

/**
 * Writes a file's cleaned text while it is still as read; false when it changed since. The
 * revision keeps the earlier text with the values out, so its Undo puts back dropped lines only;
 * a file where the clean-up only named values gets none, since there is nothing to put back.
 */
async function rewrite(task: Task, memory: string, file: Rewrite): Promise<{ revision: number | null } | false> {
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

/** Takes the dream's values out of every revision that kept them, so no Undo brings one back. */
async function scrubHistory(history: readonly Revision[], fresh: (one: SensitiveSpan) => boolean, out: number[]) {
  for (const revision of history) {
    const before = scrubState(revision.before, fresh)
    const after = scrubState(revision.after, fresh)
    if (before !== revision.before || after !== revision.after) {
      await revisions.rewriteStates(revision.id, before, after)
      out.push(revision.id)
    }
  }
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
  const dream = dreamValues(history)
  const fresh = (one: SensitiveSpan) => dream.has(one.key)
  const read = await snapshotMemory(memory, READ_LIMIT)
  if (!read.ok) {
    throw new Error(read.reason)
  }
  for (const [name, file] of read.files) {
    const out = filterLines(file.text, () => true, fresh)
    result.counted(out.kept)
    const change = { name, sha256: file.sha256, text: out.text, earlier: scrubValues(file.text, fresh) }
    const written = out.filtered === 0 ? false : await rewrite(task, memory, change)
    if (written !== false) {
      result.changed(written.revision, out.filtered)
    }
  }
  await scrubHistory(history, fresh, result.scrubbed)
}

/** The audit of one run of an agent's clean-up: counts and revision ids, never text. */
function cleanupEvent(task: Task, result: TaskCleanup, failed: boolean): Parameters<typeof audit.record>[0] {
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
      scrubbed: result.scrubbed.length,
      scrubbed_revisions: result.scrubbed.slice(0, AUDIT_IDS).map(String),
      ...(failed ? { complete: false } : {}),
    },
  }
}

/**
 * One agent's clean-up, recorded and audited with what it did even when it fails partway; a
 * failed one runs again at the next Clean notes and finds only what is left.
 */
async function cleanAgent(task: Task): Promise<TaskCleanup> {
  const result = new TaskCleanup()
  let failed = true
  try {
    await cleanNotes(task, result)
    failed = false
    return result
  } finally {
    const did = result.files + result.scrubbed.length + result.own > 0
    const row = { task_id: task.id, cleaned: result.cleaned, own: result.own, revisions: result.revisions }
    await audit.recordWith(
      async (tx) => memoryCleanups.record({ ...row, complete: !failed }, tx),
      () => (did ? cleanupEvent(task, result, failed) : null),
    )
  }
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
