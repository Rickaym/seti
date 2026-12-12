import { USAGE_RETENTION_DAYS } from '@seti/shared'
import type { Db } from '../pg.js'
import type { UsageEntry, UsageTally } from '../usage/tally.js'

const DAY_MS = 24 * 60 * 60 * 1000
/** A call with no end after this long never ends; its open row goes. */
const OPEN_DAYS = 2

interface OpenCall {
  call_id: string
  usage_id: number
}

const keyOf = (row: { day: string; runtime: string; kind: string; name: string }) =>
  [row.day, row.runtime, row.kind, row.name].join('\u0000')

/** Adds the entries to the agent's rows; its workspace, name and model come from its task. */
async function addEntries(db: Db, taskId: string, entries: readonly UsageEntry[]): Promise<Map<string, number>> {
  if (entries.length === 0) {
    return new Map()
  }
  const rows = await db<{ id: number; day: string; runtime: string; kind: string; name: string }[]>`
    INSERT INTO tool_usage (day, workspace_id, task_id, agent, runtime, model, kind, name, calls, errors, asks,
      asks_denied, refused)
    SELECT v.day, t.workspace_id, t.id, t.title, COALESCE(NULLIF(v.runtime, ''), t.runtime), COALESCE(t.model, ''),
      v.kind, v.name, v.calls, v.errors, v.asks, v.asks_denied, v.refused
    FROM jsonb_to_recordset(${JSON.stringify(entries)}::text::jsonb) AS v(day TEXT, runtime TEXT, kind TEXT, name TEXT,
      calls INT, errors INT, asks INT, asks_denied INT, refused INT)
    CROSS JOIN task t WHERE t.id = ${taskId}
    ON CONFLICT (day, workspace_id, task_id, runtime, model, kind, name) DO UPDATE SET agent = EXCLUDED.agent,
      calls = tool_usage.calls + EXCLUDED.calls, errors = tool_usage.errors + EXCLUDED.errors,
      asks = tool_usage.asks + EXCLUDED.asks, asks_denied = tool_usage.asks_denied + EXCLUDED.asks_denied,
      refused = tool_usage.refused + EXCLUDED.refused
    RETURNING id, day, runtime, kind, name`
  return new Map(rows.map((row) => [keyOf(row), row.id]))
}

async function addHours(db: Db, taskId: string, tally: UsageTally): Promise<void> {
  if (tally.hours.size === 0) {
    return
  }
  await db`INSERT INTO tool_usage_hour (day, workspace_id, task_id, hour, calls)
    SELECT v.day, t.workspace_id, t.id, v.hour, v.calls
    FROM jsonb_to_recordset(${JSON.stringify([...tally.hours.values()])}::text::jsonb) AS v(day TEXT, hour INT, calls INT)
    CROSS JOIN task t WHERE t.id = ${taskId}
    ON CONFLICT (day, workspace_id, task_id, hour) DO UPDATE SET calls = tool_usage_hour.calls + EXCLUDED.calls`
}

/** Remembers calls still running, so their end can count an error against their row. */
async function openCalls(db: Db, taskId: string, open: readonly OpenCall[], at: string): Promise<void> {
  if (open.length > 0) {
    await db`INSERT INTO tool_usage_open (task_id, call_id, usage_id, started_at)
      SELECT ${taskId}, v.call_id, v.usage_id, ${at}
      FROM jsonb_to_recordset(${JSON.stringify(open)}::text::jsonb) AS v(call_id TEXT, usage_id BIGINT)
      ON CONFLICT (task_id, call_id) DO NOTHING`
  }
}

/** Ends calls an earlier row started, counting the errors against the row each started under. */
async function endCalls(db: Db, taskId: string, ended: ReadonlyMap<string, boolean>): Promise<void> {
  if (ended.size === 0) {
    return
  }
  const errored = [...ended].filter(([, error]) => error).map(([callId]) => callId)
  await db`WITH gone AS (
      DELETE FROM tool_usage_open WHERE task_id = ${taskId} AND call_id = ANY(${[...ended.keys()]})
      RETURNING usage_id, call_id)
    UPDATE tool_usage u SET errors = u.errors + e.n
    FROM (SELECT usage_id, COUNT(*)::int AS n FROM gone WHERE call_id = ANY(${errored}) GROUP BY usage_id) AS e
    WHERE u.id = e.usage_id`
}

export const toolUsage = {
  /** Writes what a live row counted: its calls, its hours, the calls left running and the ends. */
  record: async (db: Db, taskId: string, tally: UsageTally, at: string): Promise<void> => {
    const ids = await addEntries(db, taskId, [...tally.entries.values()])
    await addHours(db, taskId, tally)
    const open = [...tally.open].flatMap(([callId, key]) => {
      const id = ids.get(key)
      return id === undefined ? [] : [{ call_id: callId, usage_id: id }]
    })
    await openCalls(db, taskId, open, at)
    await endCalls(db, taskId, tally.ended)
  },
  /** Writes a backfilled agent's counts, which carry no running calls. */
  add: async (db: Db, taskId: string, tally: UsageTally): Promise<void> => {
    await addEntries(db, taskId, [...tally.entries.values()])
    await addHours(db, taskId, tally)
  },
  /** The agent's MCP calls per server name since the day, with the last day it called one. */
  mcpByServer: async (
    db: Db,
    taskId: string,
    since: string,
  ): Promise<{ server: string; calls: number; day: string }[]> =>
    db<{ server: string; calls: number; day: string }[]>`SELECT split_part(name, '/', 1) AS server,
        sum(calls)::int AS calls, max(day) AS day
      FROM tool_usage WHERE task_id = ${taskId} AND kind = 'mcp' AND day >= ${since} AND calls > 0
      GROUP BY 1`,
  /** Drops days older than the roll-up keeps, and calls that never ended. */
  prune: async (db: Db, at: Date = new Date()): Promise<void> => {
    const before = new Date(at.getTime() - USAGE_RETENTION_DAYS * DAY_MS).toISOString().slice(0, 10)
    await db`DELETE FROM tool_usage WHERE day < ${before}`
    await db`DELETE FROM tool_usage_hour WHERE day < ${before}`
    await db`DELETE FROM tool_usage_open WHERE started_at < ${new Date(at.getTime() - OPEN_DAYS * DAY_MS).toISOString()}`
  },
}
