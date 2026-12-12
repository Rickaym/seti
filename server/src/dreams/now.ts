import type { DreamNowResult, DreamRun, DreamSettings, Task } from '@seti/shared'
import { audit } from '../audit.js'
import { inBackground } from '../background.js'
import { freshFloorRefusal } from '../disk-floor.js'
import { fromDelegate, refuseAgent } from '../ea-guard.js'
import { errorText } from '../error-text.js'
import { HttpError } from '../http.js'
import { dreamSettings } from '../store/dream-nights.js'
import { dreamRuns } from '../store/dreams.js'
import { chooseAgents } from './planner.js'
import { dreamLimits, dreamRefusal, dreamToEnd, nightBudgetRefusal, nightOf, prepare, release } from './start.js'

/** Whether Dream now is going through the agents in this process; one pass at a time. */
let going = false

/**
 * One agent's turn in Dream now: it dreams to the end, or its skip is recorded with why. Answers
 * that dream as it ended, or that skip.
 */
export async function dreamAgent(task: Task, settings?: DreamSettings, night?: string): Promise<DreamRun | undefined> {
  const using = settings ?? (await dreamSettings.get())
  const on = night ?? (await nightOf(new Date(), using))
  const limits = dreamLimits(task, using)
  const refusal = (await dreamRefusal(task))?.text ?? (await nightBudgetRefusal(on, using))
  const ready = refusal ?? (await prepare(task))
  if (typeof ready === 'string') {
    return dreamRuns.skipped({ task_id: task.id, night: on, model: limits.model, reason: ready })
  }
  try {
    const run = await dreamRuns.start({ task_id: task.id, night: on, kind: 'manual', model: limits.model })
    await dreamToEnd(task, run, ready, limits)
    return await dreamRuns.get(run.id)
  } catch (e) {
    release(task.id)
    throw e
  }
}

/** Why the EA or a mod cannot start Dream now: it ran today already; only the user starts more. */
async function delegateRefusal(night: string): Promise<string | null> {
  return fromDelegate() && (await dreamRuns.manualOn(night))
    ? 'Dream now ran today already; only the user starts it again, in Seti.'
    : null
}

/**
 * Dream now for the whole platform: one dream of each agent the night would choose, one after
 * another under Dreaming's caps, in the background. An agent that cannot dream when its turn
 * comes is recorded as skipped with why. Agents and mods are refused; the EA starts it daily.
 */
export async function dreamNow(): Promise<DreamNowResult> {
  refuseAgent('start Dream now')
  const settings = await dreamSettings.get()
  const night = await nightOf(new Date(), settings)
  const refusal = going
    ? 'Dream now is going through the agents already.'
    : ((await freshFloorRefusal()) ?? (await delegateRefusal(night)))
  if (refusal !== null) {
    throw new HttpError(409, refusal)
  }
  const { chosen, skipped } = await chooseAgents(settings)
  going = true
  await audit.record({
    actor: 'user',
    kind: 'dream.now',
    subject_type: 'system',
    summary: `Started Dream now for ${String(chosen.length)} agents`,
    detail: { night, queued: chosen.length, ...skipped },
  })
  inBackground('dream now', async () => {
    try {
      for (const task of chosen) {
        await dreamAgent(task, settings, night).catch((e: unknown) => {
          process.stderr.write(`dreams: Dream now failed for ${task.id}: ${errorText(e)}\n`)
        })
      }
    } finally {
      going = false
    }
  })
  return { queued: chosen.length, skipped }
}
