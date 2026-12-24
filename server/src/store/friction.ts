import type { FrictionFields, FrictionKind, FrictionRef } from '@seti/shared'
import { now, sql, transaction } from '../db.js'

/** A transcript row as the ledger reads it. */
export interface FrictionMessageRow {
  id: number
  kind: string
  payload: string
  created_at: string
  runtime: string | null
}

/** A permission request as the ledger reads it: its tool, input for a command's words, outcome. */
export interface FrictionRequestRow {
  call_id: string | null
  tool_name: string
  input: string
  state: string
  timed_out: boolean
  created_at: string
  decided_at: string | null
}

/** An audit event of the agent the ledger counts, with its detail. */
export interface FrictionAuditRow {
  at: string
  kind: string
  detail: string
}

/** A call Away denied for the agent: its ask key, the Away it fell in and when that Away ended. */
export interface AwayDenial {
  ask_key: string
  since: string
  until: string | null
}

/** One signature of one agent on one UTC day. */
export interface FrictionDayRow {
  task_id: string
  day: string
  sig: string
  kind: FrictionKind
  tool: string | null
  fields: FrictionFields
  count: number
  calls: number
  seconds: number
  first_at: string
  last_at: string
  refs: FrictionRef[]
}

export interface FrictionScan {
  task_id: string
  from_day: string
  last_id: number
  built_at: string
}

/** The audit kinds the ledger reads: holds and blocks on egress, and continues after a limit. */
const FRICTION_AUDIT_KINDS = ['task.egress_write_held', 'task.api_key_blocked', 'task.limit_continued'] as const

export const frictionStore = {
  /** The agents the ledger covers: every unarchived one, sandboxed or not. */
  agents: async (): Promise<string[]> =>
    (await sql<{ id: string }[]>`SELECT id FROM task WHERE archived_at IS NULL ORDER BY id`).map((row) => row.id),
  /** The id of the agent's first transcript row at or after the time, or null. */
  firstId: async (taskId: string, fromIso: string): Promise<number | null> =>
    (
      await sql<{ id: number | null }[]>`SELECT min(id)::int AS id FROM task_message
        WHERE task_id = ${taskId} AND created_at >= ${fromIso}`
    ).at(0)?.id ?? null,
  lastId: async (taskId: string): Promise<number> =>
    (await sql<{ id: number | null }[]>`SELECT max(id)::int AS id FROM task_message WHERE task_id = ${taskId}`).at(0)
      ?.id ?? 0,
  /** A page of the agent's prompts, runtime rows and Seti notes from `fromId` on, in order. */
  messages: async (taskId: string, fromId: number, limit: number): Promise<FrictionMessageRow[]> =>
    sql<FrictionMessageRow[]>`SELECT id::int AS id, kind, payload, created_at, runtime FROM task_message
      WHERE task_id = ${taskId} AND id >= ${fromId} AND kind IN ('sdk', 'prompt', 'seti') ORDER BY id LIMIT ${limit}`,
  requests: async (taskId: string, fromIso: string): Promise<FrictionRequestRow[]> =>
    sql<FrictionRequestRow[]>`SELECT call_id, tool_name, input, state, timed_out, created_at, decided_at
      FROM permission_request WHERE task_id = ${taskId} AND created_at >= ${fromIso} AND NOT away_allowed
      ORDER BY created_at, id`,
  audits: async (taskId: string, fromIso: string): Promise<FrictionAuditRow[]> =>
    sql<FrictionAuditRow[]>`SELECT at, kind, detail FROM audit_event
      WHERE kind = ANY(${[...FRICTION_AUDIT_KINDS]}) AND subject_type = 'task' AND subject_id = ${taskId}
        AND at >= ${fromIso} ORDER BY id`,
  /** When the agent's last request or counted audit event was opened or decided, or null. */
  changedAt: async (taskId: string): Promise<string | null> =>
    (
      await sql<{ at: string | null }[]>`SELECT greatest(
          (SELECT max(greatest(created_at, coalesce(decided_at, created_at))) FROM permission_request
            WHERE task_id = ${taskId}),
          (SELECT max(at) FROM audit_event WHERE kind = ANY(${[...FRICTION_AUDIT_KINDS]})
            AND subject_type = 'task' AND subject_id = ${taskId}),
          (SELECT max(created_at) FROM away_item WHERE task_id = ${taskId})) AS at`
    ).at(0)?.at ?? null,
  /** The calls Away denied for the agent, with when each Away began and, once over, ended. */
  awayDenials: async (taskId: string): Promise<AwayDenial[]> =>
    sql<AwayDenial[]>`SELECT i.ask_key, i.away_since AS since, (
        SELECT min(e.at) FROM audit_event e WHERE e.kind = 'system.away_changed'
          AND e.detail::jsonb ->> 'since' = i.away_since) AS until
      FROM away_item i WHERE i.task_id = ${taskId} AND i.outcome = 'denied' AND i.ask_key LIKE 'permission:%'`,
  scan: async (taskId: string): Promise<FrictionScan | undefined> =>
    (
      await sql<FrictionScan[]>`SELECT task_id, from_day, last_id::int AS last_id, built_at FROM friction_scan
        WHERE task_id = ${taskId}`
    ).at(0),
  /** When the ledger was last built for any agent, or for this one. */
  builtAt: async (taskId?: string): Promise<string | null> => {
    const which = taskId === undefined ? sql`true` : sql`task_id = ${taskId}`
    const rows = await sql<{ at: string | null }[]>`SELECT max(built_at) AS at FROM friction_scan WHERE ${which}`
    return rows.at(0)?.at ?? null
  },
  /**
   * Replaces the agent's days from `fromDay` on with a fresh build, drops its days before `oldest`
   * and moves its cursor to `next`, in one transaction, so a build run twice leaves the same rows.
   */
  replace: async (
    taskId: string,
    { fromDay, oldest }: { fromDay: string; oldest: string },
    rows: readonly FrictionDayRow[],
    next: Pick<FrictionScan, 'from_day' | 'last_id'>,
  ): Promise<void> => {
    await transaction(async (tx) => {
      await tx`DELETE FROM friction_day WHERE task_id = ${taskId} AND (day >= ${fromDay} OR day < ${oldest})`
      if (rows.length > 0) {
        await tx`INSERT INTO friction_day (task_id, day, sig, kind, tool, fields, count, calls, seconds, first_at,
            last_at, refs)
          SELECT v.task_id, v.day, v.sig, v.kind, v.tool, v.fields, v.count, v.calls, v.seconds, v.first_at,
            v.last_at, v.refs
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) AS v(task_id TEXT, day TEXT, sig TEXT,
            kind TEXT, tool TEXT, fields JSONB, count INT, calls INT, seconds INT, first_at TEXT, last_at TEXT,
            refs JSONB)`
      }
      await tx`INSERT INTO friction_scan (task_id, from_day, last_id, built_at)
        VALUES (${taskId}, ${next.from_day}, ${next.last_id}, ${now()})
        ON CONFLICT (task_id) DO UPDATE SET from_day = EXCLUDED.from_day, last_id = EXCLUDED.last_id,
          built_at = EXCLUDED.built_at`
    })
  },
  /** The titles of these agents, by id. */
  titles: async (ids: readonly string[]): Promise<Map<string, string>> =>
    new Map(
      (await sql<{ id: string; title: string }[]>`SELECT id, title FROM task WHERE id = ANY(${[...ids]})`).map(
        (row) => [row.id, row.title],
      ),
    ),
  /** The rows of every agent, or of one, from `fromDay` to `toDay`, both included. */
  rows: async (fromDay: string, toDay: string, taskId?: string): Promise<FrictionDayRow[]> =>
    sql<FrictionDayRow[]>`SELECT task_id, day, sig, kind, tool, fields, count, calls, seconds, first_at, last_at, refs
      FROM friction_day WHERE day >= ${fromDay} AND day <= ${toDay}
        AND ${taskId === undefined ? sql`true` : sql`task_id = ${taskId}`}
      ORDER BY task_id, day, sig`,
  /** Drops the days older than `beforeDay`; returns how many rows went. */
  prune: async (beforeDay: string): Promise<number> =>
    (await sql`DELETE FROM friction_day WHERE day < ${beforeDay}`).count,
  /** Lets a later tick build the night again after its build failed. */
  releaseNight: async (night: string): Promise<void> => {
    await sql`UPDATE dream_night SET friction_at = NULL WHERE night = ${night}`
  },
  /** Marks the night's build as started; false when it already ran or the night is not planned. */
  claimNight: async (night: string): Promise<boolean> =>
    (
      await sql`UPDATE dream_night SET friction_at = ${now()} WHERE night = ${night} AND friction_at IS NULL
        RETURNING night`
    ).length > 0,
}
