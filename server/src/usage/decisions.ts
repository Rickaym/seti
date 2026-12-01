import type { AuditDetail, AuditEvent } from '@seti/shared'
import { sql } from '../db.js'
import { toolUsage } from '../store/usage.js'
import { toolName, UsageTally } from './tally.js'

/** The fields of an audit event that say who decided a permission for which tool. */
export interface DecisionEvent {
  at: string
  actor: AuditEvent['actor']
  kind: string
  subject_type: string
  subject_id: string | null
  detail: AuditDetail
}

/** The kinds of the permission decisions the audit log keeps. */
export const DECISION_KINDS = ['task.permission_allowed', 'task.permission_denied'] as const

/**
 * Counts a permission decision against its tool: an answer from the user (or the EA on the
 * user's word) is an ask, a refusal by Seti alone is `refused`, and an allow by the rules
 * counts nothing. Returns the agent's id when the event counted.
 */
export function countDecision(event: DecisionEvent, tally: UsageTally): string | null {
  const tool = event.detail.tool
  const denied = event.kind === 'task.permission_denied'
  if (
    !(DECISION_KINDS as readonly string[]).includes(event.kind) ||
    event.subject_type !== 'task' ||
    event.subject_id === null ||
    typeof tool !== 'string'
  ) {
    return null
  }
  if (event.actor === 'user') {
    tally.add(event.at, '', toolName(tool), { asks: 1, asks_denied: denied ? 1 : 0 })
    return event.subject_id
  }
  if (event.actor === 'system' && denied) {
    tally.add(event.at, '', toolName(tool), { refused: 1 })
    return event.subject_id
  }
  return null
}

/** Counts a permission decision as the audit log records it; other events count nothing. */
export async function recordDecision(event: DecisionEvent): Promise<void> {
  const tally = new UsageTally()
  const taskId = countDecision(event, tally)
  if (taskId !== null) {
    await toolUsage.add(sql, taskId, tally)
  }
}
