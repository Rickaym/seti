import {
  frictionLabel,
  type FrictionAgent,
  type FrictionFleetPattern,
  type FrictionLedger,
  type FrictionPattern,
} from '@seti/shared'
import { frictionStore, type FrictionDayRow } from '../store/friction.js'
import { addDays, utcDay } from './build.js'
import { fold, type Folded } from './fold.js'
import { ruleCandidates } from './rules.js'
import { FRICTION } from './thresholds.js'

/** Each day from `fromDay` to `toDay`, both included. */
export function datesBetween(fromDay: string, toDay: string): string[] {
  const dates: string[] = []
  for (let day = fromDay; day <= toDay && dates.length <= 366; day = addDays(day, 1)) {
    dates.push(day)
  }
  return dates
}

const score = (one: Pick<Folded, 'calls' | 'seconds' | 'count'>) => one.calls + one.seconds / 60 + one.count

const ranked = <T extends { case: boolean; calls: number; seconds: number; count: number }>(list: readonly T[]) =>
  list.toSorted((a, b) => (a.case === b.case ? score(b) - score(a) : Number(b.case) - Number(a.case)))

/** Which agents hit each signature, in the window and in the fleet's case window. */
export interface Reach {
  all: Map<string, Set<string>>
  recent: Map<string, Set<string>>
}

export function reachOf(rows: readonly FrictionDayRow[], recentFrom: string): Reach {
  const all = new Map<string, Set<string>>()
  const recent = new Map<string, Set<string>>()
  for (const row of rows) {
    all.set(row.sig, (all.get(row.sig) ?? new Set()).add(row.task_id))
    if (row.day >= recentFrom) {
      recent.set(row.sig, (recent.get(row.sig) ?? new Set()).add(row.task_id))
    }
  }
  return { all, recent }
}

function totals(one: Folded, dates: readonly string[]) {
  return {
    count: one.count,
    calls: one.calls,
    seconds: one.seconds,
    days: one.days.size,
    first_at: one.first_at,
    last_at: one.last_at,
    trend: dates.map((day) => one.byDay.get(day) ?? 0),
  }
}

/** One agent's signature as a pattern, with the count of other agents that hit it, never who. */
function patternOf(one: Folded, dates: readonly string[], reach: Reach): FrictionPattern {
  const agents = reach.all.get(one.sig)?.size ?? 1
  const recent = reach.recent.get(one.sig)?.size ?? 0
  return {
    kind: one.kind,
    tool: one.tool,
    fields: one.fields,
    label: frictionLabel(one.kind, one.tool, one.fields),
    ...totals(one, dates),
    case: one.kind === 'rule_candidate' || one.days.size >= FRICTION.caseDays || recent >= FRICTION.fleetAgents,
    others: Math.max(0, agents - 1),
    refs: one.refs.toSorted((a, b) => b.at.localeCompare(a.at)).slice(0, FRICTION.refsKept),
  }
}

/** An agent's patterns over the window, rule candidates included, the costliest cases first. */
export function agentPatterns(rows: readonly FrictionDayRow[], dates: readonly string[], reach: Reach) {
  const folded = [...fold(rows).values(), ...ruleCandidates(rows)]
  return ranked(folded.map((one) => patternOf(one, dates, reach)))
}

function fleetOf(rows: readonly FrictionDayRow[], dates: readonly string[], reach: Reach): FrictionFleetPattern[] {
  return ranked(
    [...fold(rows).values()].map((one) => {
      const recent = reach.recent.get(one.sig)?.size ?? 0
      return {
        kind: one.kind,
        tool: one.tool,
        fields: one.fields,
        label: frictionLabel(one.kind, one.tool, one.fields),
        ...totals(one, dates),
        case: recent >= FRICTION.fleetAgents,
        agents: reach.all.get(one.sig)?.size ?? 0,
      }
    }),
  ).slice(0, FRICTION.fleetPatterns)
}

function byAgent(rows: readonly FrictionDayRow[]): Map<string, FrictionDayRow[]> {
  const grouped = new Map<string, FrictionDayRow[]>()
  for (const row of rows) {
    grouped.set(row.task_id, [...(grouped.get(row.task_id) ?? []), row])
  }
  return grouped
}

/**
 * The ledger over the last `days`: each agent's top patterns with their records, and the fleet's
 * signatures by count of agents. With `task`, only that agent, still with fleet counts.
 */
export async function readLedger(days: number, task?: string, at = new Date()): Promise<FrictionLedger> {
  const toDay = utcDay(at)
  const fromDay = addDays(toDay, 1 - days)
  const dates = datesBetween(fromDay, toDay)
  const rows = await frictionStore.rows(fromDay, toDay)
  const reach = reachOf(rows, addDays(toDay, 1 - FRICTION.fleetDays))
  const grouped = byAgent(task === undefined ? rows : rows.filter((row) => row.task_id === task))
  const titles = await frictionStore.titles([...grouped.keys()])
  const agents: FrictionAgent[] = [...grouped].flatMap(([taskId, own]) => {
    const title = titles.get(taskId)
    if (title === undefined) {
      return []
    }
    const patterns = agentPatterns(own, dates, reach)
    const sum = (key: 'count' | 'calls' | 'seconds') => own.reduce((total, row) => total + row[key], 0)
    return [
      {
        task_id: taskId,
        title,
        count: sum('count'),
        calls: sum('calls'),
        seconds: sum('seconds'),
        patterns: patterns.slice(0, FRICTION.topPatterns),
      },
    ]
  })
  return {
    days,
    built_at: await frictionStore.builtAt(task),
    building: false,
    dates,
    fleet: task === undefined ? fleetOf(rows, dates, reach) : [],
    agents: agents.toSorted((a, b) => score(b) - score(a)),
  }
}

/** Signatures over the case thresholds across every agent in the fleet's window, for the audit. */
export async function countCases(at = new Date()): Promise<number> {
  const toDay = utcDay(at)
  const fromDay = addDays(toDay, 1 - FRICTION.fleetDays)
  const rows = await frictionStore.rows(fromDay, toDay)
  const reach = reachOf(rows, fromDay)
  const dates = datesBetween(fromDay, toDay)
  return [...byAgent(rows).values()].reduce(
    (sum, own) => sum + agentPatterns(own, dates, reach).filter((one) => one.case).length,
    0,
  )
}
