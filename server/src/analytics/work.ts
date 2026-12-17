import type { MessageBody, RuntimeEvent, StoredRuntime } from '@seti/shared'
import type { Context, Next } from 'hono'
import { routePath } from 'hono/route'
import { isSecurityRoute } from './local-only.js'
import { track } from './track.js'

const MAX_STEPS = 100_000

/** The runtime a stored message came from: Claude Code's carry none. */
const runtimeOf = (body: MessageBody): StoredRuntime | null => {
  if (body.kind !== 'sdk') {
    return null
  }
  return body.runtime ?? 'claude'
}

/** Counts each turn a runtime ended: how it ended, what began it, its steps, time and cost. */
export function trackTurnEnds(body: MessageBody, events: readonly RuntimeEvent[]): void {
  const runtime = runtimeOf(body)
  if (runtime === null) {
    return
  }
  for (const event of events) {
    if (event.type === 'turn.ended') {
      track(
        'turn_finished',
        {
          runtime,
          status: event.status,
          cause: event.cause,
          steps: Math.min(MAX_STEPS, Math.max(0, Math.round(event.steps ?? 0))),
          duration_ms: Math.max(0, Math.round(event.durationMs ?? 0)),
          cost_cents: Math.max(0, Math.round((event.costUsd ?? 0) * 100)),
        },
        { outside: 'agent' },
      )
    }
  }
}

/**
 * Writes never counted: background ones too frequent to mean anything about use (presence,
 * read marks, lookups, the client's reports), and the analytics switch and Delete, so that
 * Delete leaves none.
 */
const UNCOUNTED = new Set([
  'PUT /api/notifications/focus',
  'POST /api/prs/lookup',
  'POST /api/tasks/:id/seen',
  'POST /api/tasks/:id/sources',
  'PUT /api/notifications/devices/:device_id/scope',
  'POST /api/analytics/events',
  'PATCH /api/ea/offer',
  'PUT /api/analytics',
  'DELETE /api/analytics/events',
])

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Writes count in a lane of their own, so a busy UI never crowds out approvals and the like. */
const WRITE_LANE = { name: 'write', cap: 120 }

function statusClass(status: number): '2xx' | '3xx' | '4xx' | '5xx' {
  if (status >= 500) {
    return '5xx'
  }
  if (status >= 400) {
    return '4xx'
  }
  return status >= 300 ? '3xx' : '2xx'
}

/**
 * Counts a write by the route that answered it, never its path, query or body: a route Seti's
 * router declares, with parameters for ids. A catch-all route, which could hold a path, is
 * never counted, nor are the writes above (ANL-11).
 */
export async function trackWrite(c: Context, next: Next): Promise<void> {
  const started = performance.now()
  await next()
  const method = c.req.method
  const route = routePath(c)
  if (!WRITES.has(method) || route.includes('*') || UNCOUNTED.has(`${method} ${route}`)) {
    return
  }
  const props = {
    route,
    method: method as 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    status: statusClass(c.res.status),
    duration_ms: Math.round(performance.now() - started),
  }
  track('api_write', props, { lane: WRITE_LANE, local: isSecurityRoute(method, route) })
}
