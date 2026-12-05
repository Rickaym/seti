import { createHash } from 'node:crypto'
import { DEFAULT_AWAY_MESSAGE, type AwayMode, type AwayOutcome } from '@seti/shared'
import { audit } from './audit.js'
import { tasks } from './db.js'
import { recordAck } from './request-acks.js'
import { away } from './store/away.js'

/** The Away that is on now: when it began, the words agents read, and its mode. */
export interface AwayOn {
  since: string
  message: string
  mode: AwayMode
}

/** The Away that is on, or null; one past its end time counts as off before its timer ends it. */
export async function awayNow(at = Date.now()): Promise<AwayOn | null> {
  const row = await away.get()
  if (row.since === null || (row.until !== null && Date.parse(row.until) <= at)) {
    return null
  }
  return { since: row.since, message: row.message ?? DEFAULT_AWAY_MESSAGE, mode: row.mode }
}

const AGAIN = 'Do not ask again until the user is back.'

/** How the agent's text marks Away's answer: Flow says in one clause that low-stakes calls run. */
const MARKS: Record<AwayMode, string> = { hold: '[Away]', flow: '[Away; only low-stakes calls run]' }

/** What the agent reads in place of the user's answer: the user's words, marked as Away's. */
export const awayText = (message: string, repeats = 0, mode: AwayMode = 'hold') => {
  const said = `${MARKS[mode]} ${message}`
  return repeats > 0 ? `${said} ${AGAIN}` : said
}

/** What the agent reads beside a call Flow allowed once. */
export const allowedText = () => `${MARKS.flow} Allowed once while the user is away.`

/** One request Away answers: what it did, the same key for the same ask, and a few words of it. */
export interface AwayAsk {
  outcome: AwayOutcome
  key: string
  what: string
  /** A change request stays pending in Requests, so it leaves no row to acknowledge. */
  waits?: boolean
  /** The kind of low-stakes call that let Flow allow it. */
  flowKind?: string
}

/** A key for the same ask asked again, from its kind and its parts. */
export const askKey = (kind: string, ...parts: readonly unknown[]) =>
  `${kind}:${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)}`

type AwayListener = (taskId: string, ask: AwayAsk) => void

const listeners = new Set<AwayListener>()

/** Tells the listener of each first answer Away gives, such as the transcript's note of it. */
export function onAwayAnswer(listener: AwayListener): void {
  listeners.add(listener)
}

const VERBS: Record<AwayOutcome, string> = {
  denied: 'Denied',
  answered: 'Answered',
  shelved: 'Shelved',
  allowed: 'Allowed once',
}

/** Every call Flow allows is audited as Seti's, with the kind that let it through. */
async function auditAllowed(taskId: string, ask: AwayAsk): Promise<void> {
  const title = (await tasks.get(taskId))?.title ?? taskId
  await audit.record({
    actor: 'system',
    kind: 'task.away_allowed',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Allowed once a call of task "${title}" while the user is away, in Flow: ${ask.what}`,
    detail: { title, what: ask.what, reason: 'away', mode: 'flow', flow_kind: ask.flowKind ?? null },
  })
}

/**
 * Records that Away answered the agent's request in the user's place, and returns what the agent
 * reads. Hold never grants: it denies, answers with the user's away words, or shelves; Flow also
 * allows once a call away-flow.ts proves low-stakes. The first answer and the first repeat are
 * audited as Seti's, never the user's, later repeats only counted; every Flow allow is audited.
 */
export async function answerAway(taskId: string, on: AwayOn, ask: AwayAsk): Promise<string> {
  const repeats = await away.record({
    away_since: on.since,
    task_id: taskId,
    outcome: ask.outcome,
    ask_key: ask.key,
    what: ask.what,
  })
  const text = ask.outcome === 'allowed' ? allowedText() : awayText(on.message, repeats, on.mode)
  if (ask.waits !== true) {
    await recordAck({ task_id: taskId, reason: 'away', outcome: ask.outcome, ask_key: ask.key, what: ask.what })
  }
  if (ask.outcome === 'allowed') {
    await auditAllowed(taskId, ask)
  } else if (repeats <= 1) {
    const title = (await tasks.get(taskId))?.title ?? taskId
    const again = repeats === 0 ? '' : ' again, and told it not to ask until the user is back'
    await audit.record({
      actor: 'system',
      kind: 'task.away_answered',
      subject_type: 'task',
      subject_id: taskId,
      summary: `${VERBS[ask.outcome]} the request of task "${title}" while the user is away${again}: ${ask.what}`,
      detail: { title, outcome: ask.outcome, what: ask.what, reason: 'away', mode: on.mode, repeat: repeats > 0 },
    })
  }
  if (repeats === 0) {
    for (const listener of listeners) {
      listener(taskId, ask)
    }
  }
  return text
}

/** Answers the request in the user's place when Away is on; null when the user is here. */
export async function answerIfAway(taskId: string, ask: AwayAsk): Promise<string | null> {
  const on = await awayNow()
  return on === null ? null : answerAway(taskId, on, ask)
}
