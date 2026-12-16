import type { FrictionAgent, FrictionFleetPattern, FrictionLedger, FrictionPattern, FrictionRef } from '@seti/mod-api'

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** Minutes, or hours past two of them, rounded; empty under half a minute. */
function costTime(seconds: number): string {
  if (seconds < 30) {
    return ''
  }
  const minutes = Math.round(seconds / 60)
  return minutes >= 120 ? `${String(Math.round(minutes / 60))} h` : `${String(minutes)} min`
}

type Totals = Pick<FrictionPattern, 'count' | 'calls' | 'seconds' | 'days'>

/** What a pattern cost in a line: occurrences, calls, time and the days it came back on. */
function costLine(totals: Totals): string {
  return [
    plural(totals.count, 'time'),
    ...(totals.calls > 0 ? [plural(totals.calls, 'call')] : []),
    ...[costTime(totals.seconds)].filter((text) => text !== ''),
    plural(totals.days, 'day'),
  ].join(', ')
}

/** An agent's pattern in a line, with how many other agents hit it. */
export const patternLine = (pattern: FrictionPattern): string =>
  pattern.others > 0 ? `${costLine(pattern)}; ${plural(pattern.others, 'other agent')}` : costLine(pattern)

export const fleetLine = (pattern: FrictionFleetPattern): string =>
  `${costLine(pattern)}; ${plural(pattern.agents, 'agent')}`

/** An agent's whole friction in a line. */
export const agentLine = (agent: FrictionAgent): string =>
  [
    plural(agent.patterns.length, 'pattern'),
    ...(agent.calls > 0 ? [plural(agent.calls, 'call')] : []),
    ...[costTime(agent.seconds)].filter((text) => text !== ''),
  ].join(', ')

/** When a record was written, as a short local date and time. */
export const recordLabel = (ref: FrictionRef): string =>
  new Date(ref.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** When the ledger was built, or that it is being built. */
export function builtText(ledger: Pick<FrictionLedger, 'built_at' | 'building'>): string {
  if (ledger.building) {
    return ', building now'
  }
  return ledger.built_at === null ? ', not built yet' : `, built ${recordLabel({ id: 0, at: ledger.built_at })}`
}

/** The words find opens with on a record: the tool's own name, or what happened. */
export function findWord(pattern: Pick<FrictionPattern, 'tool' | 'kind'>): string {
  const tool = pattern.tool?.split('__').at(-1)
  return tool === undefined || tool === '' ? pattern.kind.replaceAll('_', ' ') : tool
}
