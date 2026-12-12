import { countableHost, isReachVia, OTHER_HOST, type ReachedCount, type ReachedHost, type ReachUse } from '@seti/shared'
import { sql } from '../db.js'

/** Days of counts kept, so a 30-day window always has its whole range. */
export const EGRESS_KEEP_DAYS = 35

/** Distinct hosts kept per agent and day; requests to further hosts count under `other`. */
export const MAX_DAY_HOSTS = 200

/** Hosts listed in a reach record, most requests first. */
const REACHED_LISTED = 50

const DAY_MS = 24 * 60 * 60 * 1000

const keyOf = (count: ReachedCount) => [count.day, count.host, String(count.port), count.via].join('\u0000')

/** The counts with hosts past the day's cap folded into `other`, one entry per key. */
async function folded(taskId: string, counts: readonly ReachedCount[]): Promise<ReachedCount[]> {
  const days = [...new Set(counts.map((count) => count.day))]
  const rows = await sql<{ day: string; host: string }[]>`SELECT DISTINCT day, host FROM egress_day
    WHERE task_id = ${taskId} AND day = ANY(${days})`
  const known = new Map(days.map((day) => [day, new Set<string>()]))
  for (const row of rows) {
    known.get(row.day)?.add(row.host)
  }
  const merged = new Map<string, ReachedCount>()
  for (const count of counts) {
    const hosts = known.get(count.day) ?? new Set<string>()
    const named = countableHost(count.host) ? count.host : OTHER_HOST
    const host = hosts.has(named) || hosts.size < MAX_DAY_HOSTS ? named : OTHER_HOST
    hosts.add(host)
    const entry = { ...count, host }
    const seen = merged.get(keyOf(entry))
    merged.set(
      keyOf(entry),
      seen === undefined
        ? entry
        : { ...seen, requests: seen.requests + entry.requests, writes: seen.writes + entry.writes },
    )
  }
  return [...merged.values()]
}

export const egressDays = {
  /** Adds a node's counts to the agent's day rows; the counts carry no path, query or body. */
  add: async (taskId: string, counts: readonly ReachedCount[]): Promise<void> => {
    if (counts.length === 0) {
      return
    }
    const rows = await folded(taskId, counts)
    await sql`INSERT INTO egress_day (task_id, day, host, port, via, requests, writes)
      SELECT ${taskId}, v.day, v.host, v.port, v.via, v.requests, v.writes
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb)
        AS v(day TEXT, host TEXT, port INT, via TEXT, requests BIGINT, writes BIGINT)
      ON CONFLICT (task_id, day, host, port, via) DO UPDATE SET
        requests = egress_day.requests + EXCLUDED.requests, writes = egress_day.writes + EXCLUDED.writes`
  },
  /** The hosts the agent reached since the day, by host, port and route, most requests first. */
  forTask: async (taskId: string, sinceDay: string): Promise<ReachedHost[]> => {
    const rows = await sql<
      { host: string; port: number; via: string; requests: number; writes: number; last_day: string }[]
    >`
      SELECT host, port, via, sum(requests)::float8 AS requests, sum(writes)::float8 AS writes, max(day) AS last_day
      FROM egress_day WHERE task_id = ${taskId} AND day >= ${sinceDay}
      GROUP BY host, port, via ORDER BY requests DESC, host LIMIT ${REACHED_LISTED}`
    return rows.flatMap(({ via, ...row }) => (isReachVia(via) ? [{ ...row, via }] : []))
  },
  /** The agent's requests and writes since the day per route, with the last day it used each. */
  byRoute: async (taskId: string, sinceDay: string): Promise<Map<string, ReachUse>> => {
    const rows = await sql<{ via: string; requests: number; writes: number; last_day: string }[]>`
      SELECT via, sum(requests)::float8 AS requests, sum(writes)::float8 AS writes, max(day) AS last_day
      FROM egress_day WHERE task_id = ${taskId} AND day >= ${sinceDay} GROUP BY via`
    return new Map(rows.map(({ via, ...use }) => [via, use]))
  },
  /** The UTC day counting began on this install. */
  since: async (): Promise<string | null> => {
    const rows = await sql<{ applied_at: string }[]>`SELECT applied_at FROM schema_migration
      WHERE name = 'egress_days'`
    return rows.at(0)?.applied_at.slice(0, 10) ?? null
  },
  /** Drops days older than the counts are kept. */
  prune: async (at: Date = new Date()): Promise<void> => {
    const before = new Date(at.getTime() - EGRESS_KEEP_DAYS * DAY_MS).toISOString().slice(0, 10)
    await sql`DELETE FROM egress_day WHERE day < ${before}`
  },
}
