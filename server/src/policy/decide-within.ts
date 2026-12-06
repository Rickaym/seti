import { withinBudget } from './budget.js'
import { decide } from './evaluate.js'
import { namedPaths } from './named-paths.js'
import type { Decision, PolicyCall, PolicyContext } from './types.js'

/** A decision takes well under a millisecond; one that runs this long is stopped and held. */
const DECISION_BUDGET_MS = 1000

/** The call's size as Seti read it, never its text. */
function sizeOf(call: PolicyCall): string {
  const bytes = Buffer.byteLength(JSON.stringify([call.command ?? '', call.reads, call.writes, call.params]))
  return `${(bytes / 1024).toFixed(1)} KB`
}

/** One line on stderr naming the call's tool and size, beside the loop watch's `heap:` lines. */
function overran(what: string, call: PolicyCall, ms: number): void {
  const tool = call.mcp === undefined ? call.name : 'mcp'
  process.stderr.write(`heap: ${what} ran past ${String(ms)} ms and was stopped; tool ${tool}, ${sizeOf(call)}\n`)
}

/** Seti's decision within the time budget; past it the call is held for the user. */
export function decideWithin(call: PolicyCall, ctx: PolicyContext, ms = DECISION_BUDGET_MS): Decision {
  const decided = withinBudget(ms, () => decide(call, ctx))
  if (decided !== null) {
    return decided
  }
  overran('a permission decision', call, ms)
  return { verdict: 'ask', step: 'unreadable', rule: null, reason: 'Seti stopped reading the call: it took too long' }
}

/** The paths a call names, within the time budget; past it none. */
export function namedPathsWithin(call: PolicyCall, ctx: Pick<PolicyContext, 'cwd' | 'home'>): string[] {
  const named = withinBudget(DECISION_BUDGET_MS, () => namedPaths(call, ctx))
  if (named === null) {
    overran('reading the paths of a call', call, DECISION_BUDGET_MS)
  }
  return named ?? []
}
