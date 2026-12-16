import type { FrictionPattern, Task } from '@seti/shared'
import { addDays, utcDay } from '../friction/build.js'
import { freshenAgent } from '../friction/job.js'
import { agentPatterns, datesBetween, reachOf } from '../friction/ledger.js'
import { FRICTION } from '../friction/thresholds.js'
import { frictionStore } from '../store/friction.js'
import { ToolRefusal, type ToolContext } from './tool.js'

const LISTED = 20
const DEFAULT_DAYS = 7
/** Other agents sharing a signature before it is marked fleet-wide; the count is never shown. */
const FLEET_WIDE = 2

interface FrictionArgs {
  query?: string | undefined
  since?: string | undefined
  until?: string | undefined
}

/** A since or until as a UTC day: today, yesterday, a date or an ISO time; null when unreadable. */
function dayOf(value: string | undefined, at: Date): string | null {
  if (value === undefined) {
    return null
  }
  const word = value.trim().toLowerCase()
  if (word === 'today' || word === 'yesterday') {
    return addDays(utcDay(at), word === 'today' ? 0 : -1)
  }
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : utcDay(new Date(ms))
}

function windowOf(args: FrictionArgs, at: Date): { from: string; to: string } {
  const today = utcDay(at)
  const to = dayOf(args.until, at) ?? today
  const oldest = addDays(today, -FRICTION.keepDays)
  const from = dayOf(args.since, at) ?? addDays(to, 1 - DEFAULT_DAYS)
  if (from > to) {
    throw new ToolRefusal('since is after until; give a window that starts first.')
  }
  return { from: from < oldest ? oldest : from, to }
}

const haystack = (pattern: FrictionPattern) =>
  [pattern.label, pattern.kind, pattern.tool ?? '', ...Object.values(pattern.fields).flat().map(String)]
    .join(' ')
    .toLowerCase()

/** A pattern as an agent reads it: what, how often and at what cost, and where in its transcript. */
const agentView = (pattern: FrictionPattern) => ({
  pattern: pattern.label,
  kind: pattern.kind,
  tool: pattern.tool,
  fields: pattern.fields,
  count: pattern.count,
  calls: pattern.calls,
  minutes: Math.round(pattern.seconds / 6) / 10,
  days: pattern.days,
  first_at: pattern.first_at,
  last_at: pattern.last_at,
  repeats: pattern.case,
  ...(pattern.others >= FLEET_WIDE ? { fleet_wide: true } : {}),
  records: pattern.refs,
})

/**
 * The caller's own friction ledger: its top patterns over a window, or those whose tool, kind,
 * error code, refusal or words match `query`. Other agents show only as a flag on a signature two
 * or more of them share.
 */
export async function ownFriction(ctx: ToolContext, task: Pick<Task, 'id'>, args: FrictionArgs, at = new Date()) {
  if (task.id !== ctx.caller.id) {
    throw new ToolRefusal('where=friction reads only your own friction ledger; name yourself as the task.')
  }
  await freshenAgent(task.id, at)
  const { from, to } = windowOf(args, at)
  const rows = await frictionStore.rows(from, to)
  const reach = reachOf(rows, addDays(to, 1 - FRICTION.fleetDays))
  const own = rows.filter((row) => row.task_id === task.id)
  const words =
    args.query
      ?.toLowerCase()
      .split(/\s+/)
      .filter((word) => word !== '') ?? []
  const patterns = agentPatterns(own, datesBetween(from, to), reach).filter((pattern) =>
    words.every((word) => haystack(pattern).includes(word)),
  )
  return {
    window: { since: from, until: to },
    patterns: patterns.slice(0, LISTED).map(agentView),
    more: Math.max(0, patterns.length - LISTED),
    records:
      'Records are message ids and times in your transcript; find_in_transcript with include_tools and the tool name finds the calls.',
  }
}
