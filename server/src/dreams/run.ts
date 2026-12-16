import fs from 'node:fs/promises'
import path from 'node:path'
import type { DreamProposalInput, DreamReport, DreamRun, Task } from '@seti/shared'
import { sharedMemory } from '../agent-memory.js'
import { agentPaths } from '../agent-paths.js'
import { audit } from '../audit.js'
import { errorText } from '../error-text.js'
import { launchPlan } from '../launch-plan.js'
import { maintenanceLauncher } from '../launcher.js'
import type { DreamSession, DreamSupport } from '../runtimes/adapter.js'
import { projectSlug } from '../sandbox-mounts.js'
import { sensitiveKeys } from '../sensitive.js'
import { sandboxContext, workingDirs } from '../session-options.js'
import { StorageJobCancelled, storageWorker } from '../storage-worker.js'
import { dreamRuns, type DreamEnd } from '../store/dreams.js'
import { applyConfig, configSnapshot, type ConfigOutcome, type ConfigSnapshot } from './config-apply.js'
import { composeDigest, dayRows } from './digest.js'
import { dreamGate, type DreamPlaces } from './gate.js'
import { cutLine, dreamJob, unusedFiles, unusedText, type Unused, type UnusedList } from './idle.js'
import { forgetBefore, keepBefore, recordAfter } from './kept.js'
import { measureMemory } from './measure.js'
import { snapshotMemory, type MemorySnapshot } from './memory-snapshot.js'
import { DREAM_PROMPT_VERSION, dreamAppend, dreamMessage } from './prompt.js'
import { tidyRoots } from './proposal-checks.js'
import { fileProposal } from './proposals.js'
import { reportMarkdown } from './report.js'
import { Tally, TurnWatch } from './tally.js'
import { tidyWorkspace, type TidyOutcome } from './tidy.js'
import { dreamTools } from './tools.js'

/** What one dream may use: its model, `dream_steps`, `dream_time` and `dream_budget`. */
export interface DreamLimits {
  model: string
  steps: number
  timeMs: number
  budgetUsd: number
  /** When a nightly dream's window ends, as epoch milliseconds; it stops there. */
  until?: number
  /** Whether it ends with a tidy of the agent's workspace that Seti applies. */
  cleanups?: boolean
}

export const DREAM_LIMITS: DreamLimits = { model: 'sonnet', steps: 60, timeMs: 20 * 60_000, budgetUsd: 1 }

/** How to stop each dream that runs now, by run id. */
const stoppers = new Map<number, (reason: string) => void>()

/** Stops a running dream, keeping what it recorded; false when it is not running here. */
export function stopDream(runId: number, reason: string): boolean {
  const stop = stoppers.get(runId)
  stop?.(reason)
  return stop !== undefined
}

export interface DreamJob {
  task: Task
  run: DreamRun
  /** The agent's memory folder as the host sees it. */
  memory: string
  before: MemorySnapshot
  dream: DreamSupport
  limits: DreamLimits
}

/** The night's folder in the agent's workspace, which the dream may write: digest and report. */
const nightDir = (job: DreamJob) => path.join(agentPaths(job.task).files, 'dreams', job.run.night)

/** When the agent last dreamt to the end, which the digest starts from. */
async function lastDream(job: DreamJob): Promise<string | null> {
  const done = (await dreamRuns.forTask(job.task.id, 20)).find((run) => run.id !== job.run.id && run.state === 'done')
  return done?.ended_at ?? null
}

/** How far back the digest of an agent's first dream reaches: one day, not its whole history. */
const FIRST_DAY_MS = 24 * 60 * 60_000

async function writeDigest(job: DreamJob, since: string | null): Promise<{ file: string; empty: boolean }> {
  const from = since ?? new Date(Date.now() - FIRST_DAY_MS).toISOString()
  const { rows, truncated } = await dayRows(job.task.id, from)
  const text = composeDigest({
    title: job.task.title,
    night: job.run.night,
    since,
    rows,
    prUrls: job.task.pr_urls,
    truncated,
  })
  const file = path.join(nightDir(job), 'digest.md')
  await fs.writeFile(file, text, { mode: 0o600 })
  return { file, empty: rows.length === 0 }
}

/** The report of a dream that found nothing new since the last one, which runs no session. */
const NOTHING_NEW: DreamReport = {
  summary: 'Nothing new since the last dream, so its memory stayed as it was.',
  tidied: [],
  remembered: [],
  found: [],
  nothing_to_do: true,
}

/** Follows the session to its end, stopping it at the time limit or when the agent starts a turn. */
async function follow(session: DreamSession, job: DreamJob, tally: Tally, turns: TurnWatch): Promise<void> {
  const stop = (state: DreamEnd['state'], reason: string) => {
    tally.ended(state, reason)
    void session.interrupt().finally(() => {
      session.close()
    })
  }
  const { timeMs, until } = job.limits
  const atEnd = until !== undefined && until - Date.now() < timeMs
  const timer = setTimeout(
    () => {
      stop('stopped', atEnd ? 'The window ended.' : 'It reached its time limit.')
    },
    atEnd ? Math.max(0, until - Date.now()) : timeMs,
  )
  stoppers.set(job.run.id, (reason) => {
    stop('stopped', reason)
  })
  turns.arm(() => {
    stop('cut', 'The agent started a turn.')
  })
  try {
    for await (const report of session.events) {
      if (report.type === 'message') {
        tally.take(report, job.dream.reportedCost)
      }
      if (tally.overBudget(job.limits.budgetUsd)) {
        stop('stopped', 'It reached its budget.')
      }
    }
  } finally {
    stoppers.delete(job.run.id)
    clearTimeout(timer)
    turns.disarm()
    session.close()
  }
}

/** Where the dream's folders are as its sandbox shows them, for the gate and the prompt. */
function placesOf(job: DreamJob, night: string): DreamPlaces & { shared: string[] } {
  const home = sandboxContext().home
  const memory = path.join(home, '.claude', 'projects', projectSlug(job.task.cwd), 'memory')
  const shared = sharedMemory(job.task)
  const work = [job.task.cwd, ...workingDirs(job.task)]
  const known = new Set([...job.before.values()].flatMap((file) => [...sensitiveKeys(file.text)]))
  return { cwd: job.task.cwd, home, readable: [...work, memory, ...shared], memory, night, shared, known }
}

/** Lists the configuration Seti's rule finds unused beside the digest; null when there is none. */
async function writeConfig(job: DreamJob, snapshot: ConfigSnapshot): Promise<string | null> {
  if (snapshot.text === null) {
    return null
  }
  const file = path.join(nightDir(job), 'config.md')
  await fs.writeFile(file, snapshot.text, { mode: 0o600 })
  return file
}

/** Lists the agent's long-unused files beside the digest when the tidy is on; null when none. */
async function writeUnused(job: DreamJob, list: UnusedList): Promise<string | null> {
  if (list.items.length === 0) {
    return null
  }
  const file = path.join(nightDir(job), 'unused.md')
  await fs.writeFile(file, unusedText(list), { mode: 0o600 })
  return file
}

/** What Seti read before the session and acts on after it, with its own lines for the report. */
interface Before {
  snapshot: ConfigSnapshot
  listed: ReadonlyMap<string, Unused>
  found: string[]
}

const NOTHING_BEFORE: Before = { snapshot: { items: new Map(), text: null }, listed: new Map(), found: [] }
const NOT_LISTED: UnusedList = { items: [], cut: null }

/**
 * Lists the long-unused files in the storage worker when the tidy is on. Stopping the dream or a
 * turn of the agent cancels the look and ends the dream; null then. A failed look lists nothing.
 */
async function listUnused(job: DreamJob, tally: Tally, turns: TurnWatch): Promise<UnusedList | string | null> {
  if (job.limits.cleanups !== true) {
    return NOT_LISTED
  }
  const name = dreamJob(job.task.id, `unused ${String(job.run.id)}`)
  const stop = (state: DreamEnd['state'], reason: string) => {
    tally.ended(state, reason)
    storageWorker.cancel((queued) => queued === name)
  }
  stoppers.set(job.run.id, (reason) => {
    stop('stopped', reason)
  })
  turns.arm(() => {
    stop('cut', 'The agent started a turn.')
  })
  try {
    return await unusedFiles(tidyRoots(job.task), name)
  } catch (e) {
    return e instanceof StorageJobCancelled ? null : `Seti: the list of long-unused files stopped: ${String(e)}`
  } finally {
    stoppers.delete(job.run.id)
    turns.disarm()
  }
}

async function dreamSession(job: DreamJob, tally: Tally, night: string, turns: TurnWatch): Promise<Before> {
  const since = await lastDream(job)
  const { file: digest, empty } = await writeDigest(job, since)
  if (empty && since !== null) {
    tally.reported(NOTHING_NEW)
    return NOTHING_BEFORE
  }
  const looked = await listUnused(job, tally, turns)
  if (looked === null) {
    return NOTHING_BEFORE
  }
  const list = typeof looked === 'string' ? NOT_LISTED : looked
  const found = [
    ...(typeof looked === 'string' ? [looked] : []),
    ...(list.cut === null ? [] : [`Seti: ${cutLine(list.cut)}`]),
  ]
  const listed = new Map(list.items.map((item) => [item.path, item]))
  const snapshot = await configSnapshot(job.task.id, job.run.night)
  const launcher = await maintenanceLauncher(job.task, { writable: [night] }, await launchPlan(job.task))
  if (launcher === null) {
    throw new Error('The agent runs without the sandbox, so a dream could not be contained.')
  }
  const places = placesOf(job, night)
  const gate = async (call: Parameters<typeof dreamGate>[0]) => {
    const refusal = await dreamGate(call, places, job.memory)
    tally.denied(refusal)
    return refusal
  }
  const propose =
    listed.size === 0 ? null : async (input: DreamProposalInput) => fileProposal(job.task, job.run, listed, input)
  const tools = dreamTools(async (report) => {
    tally.reported(report)
    return Promise.resolve()
  }, propose)
  const spec = {
    taskId: job.task.id,
    cwd: job.task.cwd,
    dirs: workingDirs(job.task),
    model: job.limits.model,
    append: await dreamAppend(job.task.id, job.task.title, places.memory),
    prompt: dreamMessage({
      night: job.run.night,
      lastDream: since,
      digest,
      config: await writeConfig(job, snapshot),
      unused: await writeUnused(job, list),
      memory: places.memory,
      shared: places.shared,
      maxSteps: job.limits.steps,
      budgetUsd: job.limits.budgetUsd,
      cleanups: job.limits.cleanups === true,
    }),
    maxTurns: job.limits.steps,
    budgetUsd: job.limits.budgetUsd,
  }
  await dreamRuns.promptUsed(job.run.id, DREAM_PROMPT_VERSION)
  const session = await job.dream.open(spec, launcher, { gate, tools }, new AbortController())
  await follow(session, job, tally, turns)
  return { snapshot, listed, found }
}

/** Applies the dream's configuration decisions; a failure becomes a line of the report. */
async function configAfter(job: DreamJob, tally: Tally, snapshot: ConfigSnapshot): Promise<ConfigOutcome> {
  if (snapshot.items.size === 0) {
    return { applied: [], found: [] }
  }
  try {
    return await applyConfig({ ...job, snapshot }, tally.report?.config ?? [], tally.end?.state ?? 'done')
  } catch (e) {
    return {
      applied: [],
      found: [`Seti: the configuration changes stopped: ${errorText(e)}`],
    }
  }
}

/** Keeps the memory folder's size, files and loaded index at the dream's start and its end. */
async function measure(job: DreamJob): Promise<void> {
  const now = await snapshotMemory(job.memory)
  await dreamRuns.measured(job.run.id, measureMemory(job.before), now.ok ? measureMemory(now.files) : null)
}

/** The workspace tidy, when it is on and the agent did not start a turn during the dream. */
async function tidyAfter(
  job: DreamJob,
  tally: Tally,
  listed: ReadonlyMap<string, Unused>,
): Promise<TidyOutcome | null> {
  if (job.limits.cleanups !== true) {
    return null
  }
  if (tally.end?.state === 'cut') {
    return {
      freed: { rebuildable: 0, trash: 0 },
      found: ['Seti: left the workspace as it was, since the agent started a turn'],
    }
  }
  return tidyWorkspace(job.task, job.run, listed)
}

/**
 * Runs one dream to its end: writes the day's digest, runs the session in the agent's maintenance
 * sandbox, records each memory file it changed as a revision, tidies the workspace when that is
 * on, and stores the outcome with its audit event in one transaction, so a dream is never seen
 * ended without it.
 */
export async function runDream(job: DreamJob): Promise<DreamRun | undefined> {
  const tally = new Tally()
  const night = nightDir(job)
  await fs.mkdir(night, { recursive: true, mode: 0o700 })
  await keepBefore(job.task.id, job.run.id, job.before)
  const turns = new TurnWatch(job.task.id)
  let before = NOTHING_BEFORE
  try {
    before = await dreamSession(job, tally, night, turns)
  } catch (e) {
    tally.ended('failed', errorText(e))
  } finally {
    turns.end()
  }
  const after = await recordAfter(job.task.id, job.run, job.memory, job.before)
  await forgetBefore(job.task.id, job.run.id)
  await measure(job)
  const config = await configAfter(job, tally, before.snapshot)
  const tidy = await tidyAfter(job, tally, before.listed)
  const found = [
    ...(tally.report?.found ?? []),
    ...before.found,
    ...after.found,
    ...config.found,
    ...(tidy?.found ?? []),
  ].slice(0, 10)
  const report = tally.report === null ? null : { ...tally.report, found }
  const end: DreamEnd = {
    state: tally.end?.state ?? 'done',
    reason: tally.end?.reason ?? (report === null ? 'It ended without a report.' : null),
    cost_usd: tally.cost,
    steps: tally.steps,
    denials: tally.denials,
    memory_changes: after.changes,
    memory_filtered: after.filtered + (tally.deniedBy.sensitive ?? 0),
    report,
  }
  const heading = { title: job.task.title, night: job.run.night, prompt: DREAM_PROMPT_VERSION }
  await fs.writeFile(path.join(night, 'report.md'), reportMarkdown(heading, end, config.applied), { mode: 0o600 })
  return audit.recordWith(
    async (tx) => dreamRuns.end(job.run.id, end, tx),
    (ended) =>
      ended === undefined
        ? null
        : {
            actor: 'system',
            kind: 'dream.ended',
            subject_type: 'task',
            subject_id: job.task.id,
            summary: `A dream of ${job.task.title} ended: ${end.state}, ${String(end.memory_changes)} memory files changed`,
            detail: {
              run: job.run.id,
              state: end.state,
              steps: end.steps,
              cost_usd: end.cost_usd,
              denials: end.denials,
              denied_by: Object.entries(tally.deniedBy).map(([kind, n]) => `${kind} ${String(n)}`),
              memory_changes: end.memory_changes,
              memory_filtered: end.memory_filtered,
              config_changes: config.applied.length,
              ...(tidy === null
                ? {}
                : {
                    freed_rebuildable: tidy.freed.rebuildable,
                    freed_trash: tidy.freed.trash,
                  }),
            },
          },
  )
}
