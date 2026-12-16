import fs from 'node:fs/promises'
import path from 'node:path'
import type { DreamRun, DreamSettings, Task } from '@seti/shared'
import { audit } from '../audit.js'
import { inBackground } from '../background.js'
import { tasks } from '../db.js'
import { freshFloorRefusal } from '../disk-floor.js'
import { memoryDreamRefusal } from '../memory-floor.js'
import { pendingRequests } from '../pending-requests.js'
import type { DreamSupport } from '../runtimes/adapter.js'
import { dreamsOf } from '../runtimes/capabilities.js'
import { nightRuns } from '../store/dream-nights.js'
import { dreamRuns } from '../store/dreams.js'
import { sandboxPolicy } from '../store/sandbox.js'
import { todayZone } from '../team-active.js'
import { atWork } from './busy.js'
import { cleaning, dreaming } from './claims.js'
import { forgetBefore, keptBefore, recordAfter } from './kept.js'
import { snapshotMemory, type MemorySnapshot } from './memory-snapshot.js'
import { DREAM_LIMITS, runDream, type DreamLimits } from './run.js'

/** Claude Code's own consolidation holds this file while it runs; its mtime is its last run. */
const CLAUDE_LOCK = '.consolidate-lock'
const LOCK_FRESH_MS = 60 * 60_000

/** Why a dream does not start on an agent whose notes Seti is cleaning. */
const CLEANING = "Seti is cleaning the agent's notes; the dream waits until it is done."

/** Whether the agent waits on the user: an open question, permission or change request. */
async function waitsOnUser(taskId: string): Promise<boolean> {
  const open = await pendingRequests(taskId)
  return (
    open.questions.some((question) => question.task_id === taskId) ||
    open.permissions.length > 0 ||
    open.access.length > 0
  )
}

async function lockIsFresh(memory: string): Promise<boolean> {
  const stat = await fs.stat(path.join(memory, CLAUDE_LOCK)).catch(() => undefined)
  return stat !== undefined && Date.now() - stat.mtimeMs < LOCK_FRESH_MS
}

/** Why an agent cannot dream now; `wait` when it may later tonight, such as when it is at work. */
export interface DreamRefusal {
  text: string
  wait: boolean
}

/** Why the agent cannot dream now, or null when it can. */
export async function dreamRefusal(task: Task): Promise<DreamRefusal | null> {
  const dream = dreamsOf(task.runtime)
  const checks: [boolean | (() => Promise<boolean | string>), string, boolean][] = [
    [task.archived_at !== null, 'The agent is archived.', false],
    [async () => (await freshFloorRefusal()) ?? memoryDreamRefusal() ?? false, '', true],
    [dream === null, "The agent's runtime keeps no memory Seti can find.", false],
    [
      async () => !(await sandboxPolicy.get()).enabled || !task.sandbox,
      'The agent runs without the sandbox, so a dream could not be contained.',
      false,
    ],
    [dreaming.has(task.id), 'The agent is dreaming already.', true],
    [async () => (await atWork(task.id)) ?? false, 'The agent is at work.', true],
    [async () => waitsOnUser(task.id), 'The agent waits on the user.', true],
    [
      async () => dream !== null && lockIsFresh(dream.memory(task.cwd)),
      "Claude Code tidied this agent's memory within the hour.",
      true,
    ],
  ]
  for (const [check, text, wait] of checks) {
    const found = typeof check === 'boolean' ? check : await check()
    if (found !== false) {
      return { text: typeof found === 'string' ? found : text, wait }
    }
  }
  return null
}

/** What one dream of the agent may use under Dreaming's settings. */
export function dreamLimits(task: Pick<Task, 'model'>, settings: DreamSettings): DreamLimits {
  const model = settings.model === 'agent' ? (task.model ?? DREAM_LIMITS.model) : settings.model
  return { ...DREAM_LIMITS, model, budgetUsd: settings.dream_budget_usd, cleanups: settings.cleanups }
}

/** The local date in Dreaming's zone, else Seti's, which names the night a dream belongs to. */
export async function nightOf(at: Date, settings: DreamSettings): Promise<string> {
  const zone = settings.zone ?? (await todayZone())
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(at)
}

export interface Ready {
  dream: DreamSupport
  memory: string
  before: MemorySnapshot
}

/** The memory folder and its state before a dream, or why it cannot dream; claims the agent. */
export async function prepare(task: Task): Promise<Ready | string> {
  const dream = dreamsOf(task.runtime)
  if (dream === null) {
    return "The agent's runtime keeps no memory Seti can find."
  }
  if (dreaming.has(task.id)) {
    return 'The agent is dreaming already.'
  }
  if (cleaning.has(task.id)) {
    return CLEANING
  }
  dreaming.add(task.id)
  const memory = dream.memory(task.cwd)
  const before = await snapshotMemory(memory).catch((e: unknown) => {
    dreaming.delete(task.id)
    throw e
  })
  if (!before.ok) {
    dreaming.delete(task.id)
    return `${before.reason} A dream leaves it as it is.`
  }
  return { dream, memory, before: before.files }
}

/** Audits the start, runs the dream to its end and frees the agent; logs a line at each end. */
export async function dreamToEnd(task: Task, run: DreamRun, ready: Ready, limits: DreamLimits): Promise<void> {
  await audit.record({
    actor: run.kind === 'manual' ? 'user' : 'system',
    kind: 'dream.started',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Started a dream of ${task.title}`,
    detail: { run: run.id, night: run.night, attempt: run.attempt, model: run.model, budget_usd: limits.budgetUsd },
  })
  const began = Date.now()
  const agent = task.id.slice(0, 8)
  process.stdout.write(`dreams: agent ${agent} started dream ${String(run.id)}\n`)
  let outcome = 'failed'
  try {
    outcome = (await runDream({ task, run, ...ready, limits }))?.state ?? 'gone'
  } finally {
    dreaming.delete(task.id)
    const seconds = Math.round((Date.now() - began) / 1000)
    process.stdout.write(
      `dreams: agent ${agent} ended dream ${String(run.id)} after ${String(seconds)} s: ${outcome}\n`,
    )
  }
}

/** Releases an agent `prepare` claimed whose dream did not start. */
export const release = (taskId: string) => dreaming.delete(taskId)

/** Why the night's budget leaves no room for one more dream, or null when it does. */
export async function nightBudgetRefusal(night: string, settings: DreamSettings): Promise<string | null> {
  const spent = await nightRuns.cost(night)
  if (spent + settings.dream_budget_usd <= settings.night_budget_usd) {
    return null
  }
  return `The night's dream budget is spent: ${spent.toFixed(2)} of ${settings.night_budget_usd.toFixed(2)} dollars.`
}

/**
 * Starts a planned nightly dream the ticker chose, stopping at `until`, or says why it cannot:
 * a refusal with `wait` may pass later tonight, any other skips the dream.
 */
export async function startNightly(
  task: Task,
  planned: DreamRun,
  settings: DreamSettings,
  until: number,
): Promise<DreamRefusal | null> {
  const refusal = await dreamRefusal(task)
  const ready = refusal ?? (await prepare(task))
  if (typeof ready === 'string' || 'text' in ready) {
    return typeof ready === 'string' ? { text: ready, wait: ready === CLEANING } : ready
  }
  const limits = { ...dreamLimits(task, settings), until }
  try {
    const run = await nightRuns.claim(planned.id, limits.model)
    if (run === undefined) {
      dreaming.delete(task.id)
      return null
    }
    inBackground(`dream of task ${task.id}`, async () => dreamToEnd(task, run, ready, limits))
    return null
  } catch (e) {
    dreaming.delete(task.id)
    throw e
  }
}

/** Records what a cut dream changed in memory, from the snapshot kept at its start, if any. */
async function changesOfCut(run: DreamRun): Promise<{ changes: number; filtered: number }> {
  const before = await keptBefore(run.task_id, run.id)
  const task = await tasks.get(run.task_id)
  const memory = task === undefined ? null : (dreamsOf(task.runtime)?.memory(task.cwd) ?? null)
  if (before === null || memory === null) {
    return { changes: 0, filtered: 0 }
  }
  const { changes, filtered } = await recordAfter(run.task_id, run, memory, before)
  return { changes, filtered }
}

/**
 * Ends the dreams a restart cut, since their session ended with the process: each one's memory
 * changes are recorded first, then it is marked cut and audited in one transaction. A dream stays
 * running until then, so a second restart in between finishes it rather than losing its record.
 */
export async function cutDreamsAtStart(): Promise<void> {
  for (const run of await dreamRuns.allRunning()) {
    const memory = await changesOfCut(run)
    const changes = memory.changes
    await audit.recordWith(
      async (tx) => dreamRuns.cut(run.id, 'Seti restarted during the dream.', memory, tx),
      (cut) =>
        cut === undefined
          ? null
          : {
              actor: 'system',
              kind: 'dream.ended',
              subject_type: 'task',
              subject_id: run.task_id,
              summary: `A restart cut a dream: ${String(changes)} memory files changed`,
              detail: { run: run.id, state: cut.state, memory_changes: changes, memory_filtered: memory.filtered },
            },
    )
    await forgetBefore(run.task_id, run.id)
  }
}
