import type { EventOf } from '@seti/shared'
import { usd } from '@/lib/money'
import { DOT, plural, TURN_DONE, turnOutcome } from '@/lib/session-labels'
import { elapsedLabel } from '@/lib/time'

type TurnEnd = EventOf<'turn.ended'>

/** What a turn's end line says, part by part, so a narrow line can drop the least useful first. */
export interface TurnEndParts {
  /** How the turn ended; null on a line with edits when the turn simply finished. */
  outcome: string | null
  /** Whether the outcome reads as a failure, in the failure colour. */
  failed: boolean
  steps: string
  duration: string
  /** The cost, with the tokens it comes from when it is an estimate; empty when unknown. */
  cost: string[]
}

export const kiloTokens = (tokens: number) => `${(tokens / 1000).toFixed(1)}k`

/** The turn's cost; an estimate also shows the tokens it comes from. */
function costParts(end: TurnEnd): string[] {
  if (end.costUsd === undefined) {
    return []
  }
  if (end.costEstimated !== true || end.usage === undefined) {
    return [usd(end.costUsd)]
  }
  const tokens = end.usage.input + end.usage.output
  return [`${kiloTokens(tokens)} tokens`, `${usd(end.costUsd)} estimated`]
}

/** A turn's end in parts; a turn that edited files leaves out a plain "Turn done". */
export function turnEndParts(end: TurnEnd, interrupted: boolean, edited: boolean): TurnEndParts {
  const outcome = turnOutcome(end, interrupted)
  return {
    outcome: edited && outcome === TURN_DONE ? null : outcome,
    failed: end.status === 'error' && !interrupted,
    steps: plural(end.steps ?? 0, 'step'),
    duration: elapsedLabel(end.durationMs ?? 0),
    cost: costParts(end),
  }
}

/** The parts as one line of text, joined by middle dots as the result line reads. */
export const turnEndText = (parts: TurnEndParts): string =>
  [parts.outcome ?? '', parts.steps, parts.duration, ...parts.cost].filter((part) => part !== '').join(DOT)

/** An outcome's lead words, which a narrow line keeps whole, and the reason it may cut. */
export function splitOutcome(outcome: string): [lead: string, reason: string] {
  const at = outcome.indexOf(': ')
  return at < 0 ? [outcome, ''] : [outcome.slice(0, at), outcome.slice(at)]
}
