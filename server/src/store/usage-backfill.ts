import type { StoredMessage } from '../archive-codec.js'
import { sql, transaction } from '../db.js'
import { DECISION_KINDS, type DecisionEvent } from '../usage/decisions.js'
import type { UsageTally } from '../usage/tally.js'
import { toolUsage } from './usage.js'

/** Where the backfill stands: the cut ids, the last agent done and the last audit event read. */
export interface UsageBackfill {
  cut: number
  audit_cut: number
  after_task: string
  audit_after: number
}

export interface BackfillTask {
  id: string
  archived_at: string | null
}

/** A stored transcript row, as the backfill reads it. */
export type BackfillRow = Pick<StoredMessage, 'id' | 'kind' | 'payload' | 'created_at'> & { runtime: string | null }

type AuditRow = DecisionEvent & { id: number; detail: string }

export const usageBackfill = {
  /** Null once the backfill is done. */
  state: async (): Promise<UsageBackfill | null> =>
    (
      await sql<UsageBackfill[]>`SELECT cut::int AS cut, audit_cut::int AS audit_cut, after_task,
        audit_after::int AS audit_after FROM tool_usage_backfill`
    ).at(0) ?? null,
  /** The permission decisions after `after` up to the cut, oldest first. */
  decisions: async (after: number, cut: number, limit: number): Promise<(DecisionEvent & { id: number })[]> => {
    const rows = await sql<AuditRow[]>`SELECT id::int AS id, at, actor, kind, subject_type, subject_id, detail
      FROM audit_event WHERE kind = ANY(${[...DECISION_KINDS]}) AND id > ${after} AND id <= ${cut}
      ORDER BY id LIMIT ${limit}`
    return rows.map((row) => ({ ...row, detail: JSON.parse(row.detail) as DecisionEvent['detail'] }))
  },
  nextTask: async (after: string): Promise<BackfillTask | null> =>
    (await sql<BackfillTask[]>`SELECT id, archived_at FROM task WHERE id > ${after} ORDER BY id LIMIT 1`).at(0) ?? null,
  /** The agent's stored rows after `after` up to the cut, oldest first. */
  messages: async (taskId: string, after: number, cut: number, limit: number): Promise<BackfillRow[]> =>
    sql<BackfillRow[]>`SELECT id::int AS id, kind, payload, created_at, runtime FROM task_message
      WHERE task_id = ${taskId} AND id > ${after} AND id <= ${cut} ORDER BY id LIMIT ${limit}`,
  /** Adds what a page of audit events counted and moves past it, unless another run did. */
  commitDecisions: async (tallies: ReadonlyMap<string, UsageTally>, from: number, to: number): Promise<boolean> =>
    transaction(async (tx) => {
      const moved = await tx`UPDATE tool_usage_backfill SET audit_after = ${to} WHERE audit_after = ${from}`
      if (moved.count === 0) {
        return false
      }
      for (const [taskId, tally] of tallies) {
        await toolUsage.add(tx, taskId, tally)
      }
      return true
    }),
  /**
   * Adds one agent's counts and moves past it, unless another run already did or the agent was
   * archived or restored while it was read, when it is read again.
   */
  commitTask: async (task: BackfillTask, tally: UsageTally, after: string): Promise<boolean> =>
    transaction(async (tx) => {
      const [now] = await tx<BackfillTask[]>`SELECT id, archived_at FROM task WHERE id = ${task.id}`
      if (now !== undefined && now.archived_at !== task.archived_at) {
        return false
      }
      const moved = await tx`UPDATE tool_usage_backfill SET after_task = ${task.id} WHERE after_task = ${after}`
      if (moved.count === 0) {
        return false
      }
      await toolUsage.add(tx, task.id, tally)
      return true
    }),
  finish: async (): Promise<void> => {
    await sql`DELETE FROM tool_usage_backfill`
  },
}
