import type { UsageAgent, UsageKind, UsageReport, UsageRow, UsageServer, UsageSkill } from '@seti/shared'
import { sql } from '../db.js'

/** A range of UTC days, both ends included, in one workspace or all, for one agent or all. */
export interface UsageScope {
  from: string
  to: string
  workspace: string | null
  agent: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000
const HOURS = 24

const byCalls = <T extends { calls: number }>(a: T, b: T) => b.calls - a.calls

function serversOf(rows: readonly UsageRow[], agents: ReadonlyMap<string, number>): UsageServer[] {
  const servers = new Map<string, UsageServer>()
  for (const row of rows) {
    const [server = row.name, tool = row.name] = row.name.split('/')
    const entry = servers.get(server) ?? {
      server,
      calls: 0,
      errors: 0,
      asks: 0,
      agents: agents.get(server) ?? 0,
      tools: [],
    }
    entry.calls += row.calls
    entry.errors += row.errors
    entry.asks += row.asks
    entry.tools.push({ ...row, name: tool })
    servers.set(server, entry)
  }
  return [...servers.values()].sort(byCalls)
}

function daysOf(scope: UsageScope, rows: readonly { day: string; calls: number }[]): number[] {
  const calls = new Map(rows.map((row) => [row.day, row.calls]))
  const count = Math.round((Date.parse(scope.to) - Date.parse(scope.from)) / DAY_MS) + 1
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(Date.parse(scope.from) + i * DAY_MS).toISOString().slice(0, 10)
    return calls.get(day) ?? 0
  })
}

/** The roll-up's counts over the scope, shaped for the Usage page and the EA. */
export async function usageReport(scope: UsageScope, backfilling: boolean): Promise<UsageReport> {
  const workspace = scope.workspace === null ? sql`` : sql`AND workspace_id = ${scope.workspace}`
  const agent = scope.agent === null ? sql`` : sql`AND task_id = ${scope.agent}`
  const where = sql`day >= ${scope.from} AND day <= ${scope.to} ${workspace} ${agent}`
  const [names, days, hours, agents, skills, serverAgents] = await Promise.all([
    sql<UsageRow[]>`SELECT kind, name, SUM(calls)::int AS calls, SUM(errors)::int AS errors, SUM(asks)::int AS asks,
        SUM(asks_denied)::int AS asks_denied, SUM(refused)::int AS refused,
        COUNT(DISTINCT task_id) FILTER (WHERE calls > 0)::int AS agents
      FROM tool_usage WHERE ${where} GROUP BY kind, name ORDER BY calls DESC, name`,
    sql<
      { day: string; calls: number }[]
    >`SELECT day, SUM(calls)::int AS calls FROM tool_usage WHERE ${where} AND kind <> 'command'
      GROUP BY day`,
    sql<{ hour: number; calls: number }[]>`SELECT hour, SUM(calls)::int AS calls FROM tool_usage_hour
      WHERE ${where} GROUP BY hour`,
    sql<UsageAgent[]>`SELECT task_id, (array_agg(agent ORDER BY day DESC))[1] AS agent,
        (array_agg(workspace_id ORDER BY day DESC))[1] AS workspace_id,
        (array_agg(runtime ORDER BY calls DESC))[1] AS runtime, SUM(calls)::int AS calls, SUM(errors)::int AS errors,
        COUNT(DISTINCT day) FILTER (WHERE calls > 0)::int AS active_days
      FROM tool_usage WHERE ${where} AND kind <> 'command' GROUP BY task_id HAVING SUM(calls) > 0 ORDER BY calls DESC, task_id`,
    sql<UsageSkill[]>`SELECT name, COALESCE(SUM(calls) FILTER (WHERE kind = 'skill'), 0)::int AS by_agent,
        COALESCE(SUM(calls) FILTER (WHERE kind = 'command'), 0)::int AS by_user,
        COUNT(DISTINCT task_id)::int AS agents
      FROM tool_usage WHERE ${where} AND kind IN ('skill', 'command') AND calls > 0
      GROUP BY name ORDER BY SUM(calls) DESC, name`,
    sql<{ server: string; agents: number }[]>`SELECT split_part(name, '/', 1) AS server,
        COUNT(DISTINCT task_id)::int AS agents
      FROM tool_usage WHERE ${where} AND kind = 'mcp' AND calls > 0 GROUP BY 1`,
  ])
  const of = (kind: UsageKind) => names.filter((row) => row.kind === kind && row.calls > 0)
  const calls = names.filter((row) => row.kind !== 'command')
  const perHour = new Map(hours.map((row) => [row.hour, row.calls]))
  return {
    from: scope.from,
    to: scope.to,
    backfilling,
    calls: calls.reduce((sum, row) => sum + row.calls, 0),
    errors: calls.reduce((sum, row) => sum + row.errors, 0),
    daily: daysOf(scope, days),
    hours: Array.from({ length: HOURS }, (_, hour) => perHour.get(hour) ?? 0),
    tools: of('builtin'),
    servers: serversOf(of('mcp'), new Map(serverAgents.map((row) => [row.server, row.agents]))),
    seti: of('seti'),
    skills: [...skills],
    agents: [...agents],
    asks: names.filter((row) => row.asks > 0).sort((a, b) => (a.asks === b.asks ? b.calls - a.calls : b.asks - a.asks)),
  }
}
