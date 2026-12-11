import { chainOrigin, promptOrigin, type TurnOrigin } from '@seti/shared'
import { turnOrigins } from './store/turn-origin.js'

/** Agents the user answered or acted on since their last turn ended, as by answering a question. */
const answered = new Set<string>()

/** Notes that the user answered or acted on the agent: its running or next turn is the user's too. */
export function noteUserPart(taskId: string): void {
  answered.add(taskId)
}

/**
 * Works out and records who the agent's ending turn was for: the user when any of its prompts was
 * the user's or the user answered it meanwhile, else whoever started it; no prompt at all is
 * background work that reported back.
 */
export async function recordTurnOrigin(taskId: string): Promise<TurnOrigin> {
  const parts = (await turnOrigins.prompts(taskId)).map(promptOrigin)
  if (answered.delete(taskId)) {
    parts.push('user')
  }
  const origin = chainOrigin(parts)
  await turnOrigins.record(taskId, origin)
  return origin
}
