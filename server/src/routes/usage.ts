import { usageQuery, type UsageQuery } from '@seti/shared'
import { Hono } from 'hono'
import { ok, valid } from '../http.js'
import { usageBackfill } from '../store/usage-backfill.js'
import { usageReport, type UsageScope } from '../store/usage-report.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** The query's days as UTC dates, both ends included; a range in days ends today. */
function scopeOf(query: UsageQuery, at: Date = new Date()): UsageScope {
  const today = at.toISOString().slice(0, 10)
  const span = Number(query.days ?? 0)
  const from = query.from ?? new Date(Date.parse(today) - (span - 1) * DAY_MS).toISOString().slice(0, 10)
  return {
    from,
    to: query.to ?? today,
    workspace: query.workspace === 'all' ? null : query.workspace,
    agent: query.agent ?? null,
  }
}

/** Which tools, MCP servers and skills agents used: names and counts from the daily roll-up. */
export const usageRoutes = new Hono().get('/', valid('query', usageQuery), async (c) =>
  ok(c, await usageReport(scopeOf(c.req.valid('query')), (await usageBackfill.state()) !== null)),
)
