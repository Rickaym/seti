import { DEFAULT_AWAY_MESSAGE, type AwayInput, type AwayOutcome, type AwayState } from '@seti/shared'
import { audit } from './audit.js'
import { awayNow, onAwayAnswer, type AwayAsk } from './away-answers.js'
import { welcomeBack } from './away-return.js'
import { answerWaiting } from './away-sweep.js'
import { inBackground } from './background.js'
import { tasks } from './db.js'
import { refuseAgent } from './ea-guard.js'
import { appendMessage } from './runner.js'
import { away } from './store/away.js'
import { inLane } from './task-lane.js'

/** The timer that turns Away off at its end time, while one is set. */
let timer: ReturnType<typeof setTimeout> | null = null

const HOUR_MS = 3_600_000

/** Away as the user and the EA see it: on or off, until when, the words, and the last time away. */
export async function awayState(): Promise<AwayState> {
  const row = await away.get()
  const on = await awayNow()
  const ended = on === null && row.last_since !== null && row.ended_at !== null
  const agents = ended && row.last_since !== null ? await away.summary(row.last_since) : []
  const last =
    row.last_since !== null && row.ended_at !== null && agents.length > 0
      ? { since: row.last_since, ended_at: row.ended_at, agents }
      : null
  return {
    on: on !== null,
    since: on?.since ?? null,
    until: on === null ? null : row.until,
    message: row.message ?? DEFAULT_AWAY_MESSAGE,
    last,
  }
}

/** Sets the timer that ends this Away at its end time; none when it lasts until turned off. */
function arm(since: string, until: string | null): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
  if (until === null) {
    return
  }
  timer = setTimeout(
    () => {
      timer = null
      inBackground('away: end time', async () => endAway(since, 'timer'))
    },
    Math.max(0, Date.parse(until) - Date.now()),
  ).unref()
}

const untilText = (until: string | null) => (until === null ? 'until turned off' : `until ${until}`)

async function startAway(hours: AwayInput['hours']): Promise<void> {
  const since = new Date().toISOString()
  const until = hours === undefined || hours === null ? null : new Date(Date.now() + hours * HOUR_MS).toISOString()
  if (!(await away.start(since, until))) {
    return
  }
  await audit.record({
    actor: 'user',
    kind: 'system.away_changed',
    subject_type: 'system',
    summary: `Turned Away on, ${untilText(until)}`,
    detail: { on: true, until },
  })
  arm(since, until)
  const on = await awayNow()
  if (on !== null) {
    await answerWaiting(on)
  }
}

/** Turns off the Away that began at `since`, by the user or its end time; welcomes the user back. */
async function endAway(since: string, by: 'user' | 'timer'): Promise<void> {
  const at = new Date().toISOString()
  if (!(await away.end(since, at))) {
    return
  }
  arm(since, null)
  await audit.record({
    actor: by === 'timer' ? 'system' : 'user',
    kind: 'system.away_changed',
    subject_type: 'system',
    summary: by === 'timer' ? 'Away ended at its set time' : 'Turned Away off',
    detail: { on: false, since },
  })
  await welcomeBack(since)
}

async function setMessage(message: string): Promise<void> {
  const before = (await away.get()).message
  const next = message === '' || message === DEFAULT_AWAY_MESSAGE ? null : message
  if (before === next) {
    return
  }
  await away.setMessage(next)
  await audit.record({
    actor: 'user',
    kind: 'system.away_changed',
    subject_type: 'system',
    summary: next === null ? 'Set the Away message back to the default' : 'Changed the Away message',
    detail: { message: next ?? 'default', chars: next?.length ?? 0 },
  })
}

/**
 * Turns Away on or off, or sets its words. The user does, or the EA on the user's word; agents
 * never do. Turning it on only withholds, and turning it off grants nothing.
 */
export async function setAway(input: AwayInput): Promise<AwayState> {
  refuseAgent('turn Away on or off')
  if (input.message !== undefined) {
    await setMessage(input.message)
  }
  const row = await away.get()
  if (input.on === true && row.since === null) {
    await startAway(input.hours)
  } else if (input.on === false && row.since !== null) {
    await endAway(row.since, 'user')
  }
  return awayState()
}

const NOTES: Record<AwayOutcome, string> = {
  denied: 'Away denied',
  answered: 'Away answered',
  shelved: 'Away shelved',
}

/** Notes each first answer of Away in the agent's transcript, without holding up the agent. */
function noteAnswer(taskId: string, ask: AwayAsk): void {
  inBackground(`away note: task ${taskId}`, async () => {
    const task = await tasks.get(taskId)
    if (task?.archived_at !== null) {
      return
    }
    const payload = { error: `${NOTES[ask.outcome]} while you were away: ${ask.what}`, away: ask.outcome }
    await inLane(taskId, async () => appendMessage(taskId, { kind: 'seti', payload }))
  })
}

/** Notes each first answer of Away in the agent's transcript. */
export function watchAway(): void {
  onAwayAnswer(noteAnswer)
}

/** At startup, resumes an Away that is on: its timer, and an answer for what waits. */
export async function resumeAway(): Promise<void> {
  const row = await away.get()
  if (row.since === null) {
    return
  }
  if (row.until !== null && Date.parse(row.until) <= Date.now()) {
    await endAway(row.since, 'timer')
    return
  }
  arm(row.since, row.until)
  const on = await awayNow()
  if (on !== null) {
    await answerWaiting(on)
  }
}
