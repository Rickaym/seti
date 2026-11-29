import { randomBytes } from 'node:crypto'
import type { AgentCapabilities, ProofFeature, StoredRuntime, Task } from '@seti/shared'
import { ProofFailure, type Api } from './api.js'
import type { Echo } from './echo.js'
import { nextTurn, type Turn } from './transcript.js'

/** How long one turn may take; a feature waits on at most a few. */
export const TURN_MS = 180_000
/** How much of a wrong reply a failed row quotes. */
const REPLY_SHOWN = 120

/** A feature the run cannot try here, with the reason its row records. */
export class ProofSkip extends Error {}

/** A feature that does not apply to this model here, with the reason its row records. */
export class ProofNotApplicable extends Error {}

/** One model under proof, with what every feature needs. */
export interface Run {
  api: Api
  runtime: StoredRuntime
  model: string
  caps: AgentCapabilities
  /** Another runtime and model that can start an agent here, for Continue on; null for none. */
  other: { runtime: StoredRuntime; model: string } | null
  echo: Echo
  /** Every agent this model's run started, so its cost counts toward the budget. */
  started: string[]
}

type Feature = (run: Run) => Promise<void>

/** A word the model cannot guess, so a reply that holds it proves the turn read it. */
export const codeWord = (prefix: string) => `${prefix}-${randomBytes(3).toString('hex').toUpperCase()}`

/** The lowest effort, so a proof costs cents; only runtimes whose models take one get it. */
const LOW_EFFORT = 'low'

export async function startAgent(run: Run, prompt: string, title: string): Promise<{ task: Task; turn: Turn }> {
  const offered = await run.api.get<{ offers: { runtime: string; models: { id: string; efforts: string[] }[] }[] }>(
    '/api/runtimes',
  )
  const efforts = offered.offers
    .find((offer) => offer.runtime === run.runtime)
    ?.models.find((model) => model.id === run.model)?.efforts
  const effort = efforts?.includes(LOW_EFFORT) === true ? { effort: LOW_EFFORT } : {}
  const task = await run.api.send<Task>('POST', '/api/tasks/start', {
    prompt,
    title,
    runtime: run.runtime,
    model: run.model,
    ...effort,
  })
  run.started.push(task.id)
  return { task, turn: await nextTurn(run.api, task.id, 0, TURN_MS) }
}

/** Sends the user's next message and waits for the turn it starts. */
export async function say(run: Run, taskId: string, prompt: string, before: number): Promise<Turn> {
  await run.api.send('POST', `/api/tasks/${taskId}/messages`, { prompt })
  return nextTurn(run.api, taskId, before, TURN_MS)
}

export function must(condition: boolean, why: string): void {
  if (!condition) {
    throw new ProofFailure(why)
  }
}

/** The turn ended as it should and its reply holds `word`. */
export function replied(turn: Turn, word: string, what: string): void {
  must(turn.ended.status === 'ok', `${what}: the turn ended ${turn.ended.status} ${turn.ended.error ?? ''}`.trim())
  const reply = turn.text.replace(/\s+/g, ' ').slice(0, REPLY_SHOWN)
  must(turn.text.toUpperCase().includes(word.toUpperCase()), `${what}: the reply did not hold ${word} ("${reply}")`)
}

export type Features = Record<ProofFeature, Feature>
