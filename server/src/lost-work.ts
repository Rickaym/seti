import { clip, payloadEvents, SETI_AUTHOR, type RuntimeEvent, type SetiInput, type Task } from '@seti/shared'
import { audit } from './audit.js'
import { displayCommand } from './background-shells.js'
import { tasks } from './db.js'
import { errorText } from './error-text.js'
import { deliverPending } from './inputs.js'
import { paced, RESUME_WINDOW_MS, resumeInterrupted, type Resume, type ResumePace } from './restart-resume.js'
import { appendMessage, isRunning } from './runner.js'
import { archiveSettings } from './store/archive.js'
import { lostWork } from './store/lost-work.js'
import { permissionRequests } from './store/permissions.js'
import { questions } from './store/questions.js'
import { restartCuts } from './store/restart.js'
import { inLane } from './task-lane.js'

/** How many stopped jobs a notice names, and how much of each. */
const NAMED = 10
const LABEL_CHARS = 160

const ENDED = ['completed', 'failed', 'killed']

type JobKind = 'shell' | 'subagent' | 'other'

const KIND_WORDS: Record<JobKind, string> = { shell: 'Command', subagent: 'Subagent', other: 'Task' }

interface LostJob {
  kind: JobKind
  label: string
  /** The row that last reported it running. */
  row: number
  at: string
}

/** The background work of one agent that stopped with Seti. */
interface Loss {
  taskId: string
  jobs: LostJob[]
  /** The newest row that reported any of it. */
  report: number
}

/** Takes one report into the jobs still running: a list of them all, or one start or end. */
function applyReport(jobs: Map<string, LostJob>, event: RuntimeEvent, row: number, at: string): void {
  if (event.type === 'background.changed') {
    jobs.clear()
    for (const { id, kind, label } of event.jobs.filter((job) => job.ambient !== true)) {
      jobs.set(id, { kind, label, row, at })
    }
  } else if (event.type === 'job.started') {
    jobs.set(event.jobId, { kind: event.kind, label: event.label, row, at })
  } else if (event.type === 'job.ended' || (event.type === 'job.updated' && ENDED.includes(event.status ?? ''))) {
    jobs.delete(event.jobId)
  }
}

/**
 * The start to look back to: the last one Seti ran on from for as long as telling every agent may
 * take, so what a run of quick restarts left untold is found again.
 */
function lookBack(starts: readonly string[], at: number): string | undefined {
  let next = at
  for (const start of starts) {
    const began = Date.parse(start)
    if (next - began >= RESUME_WINDOW_MS) {
      return start
    }
    next = began
  }
  return starts.at(-1)
}

async function lossOf(taskId: string, first: number, before: string, starts: readonly string[]): Promise<Loss | null> {
  const running = new Map<string, LostJob>()
  for (const row of await lostWork.rows(taskId, first, before)) {
    for (const event of payloadEvents(row.payload, row.runtime ?? null)) {
      applyReport(running, event, row.id, row.created_at)
    }
  }
  const jobs = [...running.values()]
  const last = jobs.at(-1)
  if (last === undefined || (await lostWork.endedAfter(taskId, last.at))) {
    return null
  }
  const restarted = starts.findLast((start) => start > last.at) ?? null
  const report = Math.max(...jobs.map((job) => job.row))
  return (await lostWork.heard(taskId, report, restarted)) ? null : { taskId, jobs, report }
}

/**
 * The background work that ran when Seti last stopped, before `at`, by agent. It is read from
 * what the runtimes reported since the start before, so it needs nothing from the stop: a crash,
 * or an older Seti, leaves the same rows.
 */
export async function findLostWork(at: number): Promise<Loss[]> {
  const before = new Date(at).toISOString()
  const starts = await lostWork.starts(before)
  const from = lookBack(starts, at)
  if (from === undefined) {
    return []
  }
  const found: Loss[] = []
  for (const { task_id: taskId, first } of await lostWork.reported(from, before)) {
    const loss = await lossOf(taskId, first, before, starts)
    if (loss !== null) {
      found.push(loss)
    }
  }
  return found
}

const oneLine = (label: string) => clip(displayCommand(label).replace(/\s+/g, ' ').trim(), LABEL_CHARS)

function noticeOf({ jobs, report }: Loss, holds: boolean): SetiInput {
  const more = jobs.length - NAMED
  return {
    source: 'seti',
    kind: 'work_stopped',
    request_id: String(report),
    subject: SETI_AUTHOR,
    title: 'A restart of Seti stopped your background work',
    body: [
      'This was still running and will not report back:',
      ...jobs.slice(0, NAMED).map((job) => `- ${KIND_WORDS[job.kind]}: ${oneLine(job.label)}`),
      ...(more > 0 ? [`- and ${String(more)} more`] : []),
      'Check how far each got, and start again any you still need.',
    ].join('\n'),
    url: null,
    ...(holds ? { delivery: 'with_message' as const } : {}),
  }
}

/** Whether the agent hears of it with the user's next message or answer instead of being woken. */
async function waitsForUser(task: Task): Promise<boolean> {
  const { resume_after_restart: on } = await archiveSettings.get()
  return (
    !on ||
    task.asking ||
    !(isRunning(task.id) || task.status === 'idle') ||
    (await questions.openList(task.id)).length > 0 ||
    (await permissionRequests.pending(task.id)).length > 0
  )
}

/** Tells one agent what stopped, in a turn of its own unless it waits for the user. */
async function tell(loss: Loss): Promise<void> {
  const { taskId, jobs } = loss
  const told = await inLane(taskId, async () => {
    const task = await tasks.get(taskId)
    if (task?.archived_at !== null) {
      return null
    }
    const holds = await waitsForUser(task)
    await appendMessage(taskId, { kind: 'input', payload: noticeOf(loss, holds) })
    return { title: task.title, holds }
  })
  if (told === null) {
    return
  }
  await audit.record({
    actor: 'system',
    kind: 'task.work_stopped',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Told task "${told.title}" which background work a restart stopped`,
    detail: {
      title: told.title,
      commands: jobs.filter((job) => job.kind === 'shell').length,
      subagents: jobs.filter((job) => job.kind === 'subagent').length,
      other: jobs.filter((job) => job.kind === 'other').length,
      woken: !told.holds,
    },
  })
  if (!told.holds) {
    await deliverPending(taskId, 'system')
  }
}

/** What the agents lost, or nothing when it cannot be read: cut turns resume all the same. */
async function lossesBefore(at: number): Promise<Loss[]> {
  try {
    return await findLostWork(at)
  } catch (e) {
    process.stderr.write(`lost work: could not read it: ${errorText(e)}\n`)
    return []
  }
}

/** Whether the stop recorded the work, so the answer the agent waits for already says it stopped. */
const answerTells = async (taskId: string) => ((await restartCuts.of(taskId))?.background ?? 0) > 0

/**
 * Resumes the turns a restart cut off, then tells every other agent whose background work it
 * stopped, all at one pace. After a crash a cut turn's background work is known only from here.
 */
export async function resumeAfterRestart(resumes: readonly Resume[], at: number, pace?: ResumePace): Promise<void> {
  const losses = new Map((await lossesBefore(at)).map((loss) => [loss.taskId, loss]))
  const cut = resumes.map((each) => ({
    ...each,
    background: each.background > 0 ? each.background : (losses.get(each.taskId)?.jobs.length ?? 0),
  }))
  for (const taskId of losses.keys()) {
    if (cut.some((each) => each.taskId === taskId) || (await answerTells(taskId))) {
      losses.delete(taskId)
    }
  }
  await resumeInterrupted(cut, pace)
  await paced([...losses.values()], pace, async (loss) => {
    try {
      await tell(loss)
    } catch (e) {
      process.stderr.write(`lost work: task ${loss.taskId}: ${errorText(e)}\n`)
    }
  })
}
