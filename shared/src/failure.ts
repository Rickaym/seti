import { FAILURE_RULES, type FailureFix, type FailureKind } from './failure-rules.js'
import type { StoredRuntime } from './runtimes/stored.js'
import { startFailureReason } from './start-failure.js'

export {
  LAST_RESORT,
  OUTSIDE_SANDBOX,
  UNREACHABLE,
  type FailureFix,
  type FailureKind,
  type FailurePage,
} from './failure-rules.js'

/** A failed turn in plain words: what happened and, when Seti knows, what to do about it. */
export interface Failure {
  kind: FailureKind
  title: string
  hint: string | null
  fix: FailureFix | null
}

/** What the reader knows about the agent beyond the error text. */
export interface FailureContext {
  runtime?: StoredRuntime | undefined
  /** It ran in the sandbox; causes only a sandbox has apply only when this is true. */
  sandboxed?: boolean | undefined
}

const LIMITS: Readonly<Record<string, Failure>> = {
  error_max_turns: {
    kind: 'step_limit',
    title: 'The turn hit its step limit.',
    hint: 'Retry to let it go on.',
    fix: null,
  },
  error_max_budget_usd: { kind: 'cost_limit', title: 'The turn hit its cost limit.', hint: null, fix: null },
}

export const INTERRUPTED: Failure = {
  kind: 'interrupted',
  title: 'Seti restarted while this turn ran.',
  hint: 'Retry the turn to pick up where it stopped.',
  fix: null,
}

const START_HINT = 'Retry the turn or restart the session once the cause is fixed.'
const LINE_MAX = 120

/** An error Seti cannot name: said as such, with the error's own first line. */
function unknownFailure(raw: string): Failure {
  const line = (raw.split('\n', 1)[0] ?? '').trim()
  const clipped = line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 3).trimEnd()}...` : line
  return {
    kind: 'unknown',
    title: clipped === '' ? 'Stopped with an error.' : `Stopped with an error: ${clipped}`,
    hint: null,
    fix: null,
  }
}

/**
 * What a failed turn's error text means, from the first rule that matches; an error subtype such
 * as error_max_turns counts too. A session that could not start says so with its cause, and the
 * matching rule's hint and fix if any.
 */
export function classifyFailure(raw: string, context: FailureContext = {}): Failure {
  const limit = LIMITS[raw.trim()]
  if (limit !== undefined) {
    return limit
  }
  const applies = FAILURE_RULES.filter((rule) => rule.sandboxOnly !== true || context.sandboxed === true)
  for (const rule of applies) {
    const match = rule.test.exec(raw)
    const reading = match === null ? null : rule.read(match, context.runtime)
    if (reading !== null) {
      const start = startFailureReason(raw)
      return { kind: rule.kind, ...reading, ...(start === null ? {} : { title: start }) }
    }
  }
  const start = startFailureReason(raw)
  return start === null ? unknownFailure(raw) : { kind: 'unknown', title: start, hint: START_HINT, fix: null }
}

/** A failure as one paragraph for a push, the EA or a widget: its cause, then what to do. */
export const failureText = (failure: Failure): string =>
  failure.hint === null ? failure.title : `${failure.title} ${failure.hint}`
