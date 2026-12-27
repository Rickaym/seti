import type { AuditKind } from '@seti/shared'
import { sql } from '../db.js'
import type { StoredRow } from './pr-discovery.js'

/** The first stored row that says what an agent's background work was near the end. */
interface WorkReport {
  task_id: string
  first: number
}

type ReportRow = StoredRow & { id: number; created_at: string }

/** How many starts back a run of quick restarts is followed. */
const STARTS = 100

/** What ends an agent's process with its background work while Seti goes on. */
const ENDED_BY: readonly AuditKind[] = [
  'task.session_ended',
  'task.session_restarted',
  'task.runtime_changed',
  'task.archived',
]

/** Claude Code lists all live work with each change, and reports each end. */
const LISTED = sql`(event IN ('background.changed', 'job.updated', 'job.ended'))`
/** The turns of a Codex subagent, whose start and end are the start and end of its work. */
const CODEX_CHILD = sql`(runtime = 'codex' AND event IN ('tool.started', 'tool.ended')
  AND strpos(payload, '"child":') > 0)`

export const lostWork = {
  /** When Seti started before `before`, the newest first. */
  starts: async (before: string): Promise<string[]> =>
    (
      await sql<{ at: string }[]>`SELECT at FROM audit_event
        WHERE kind = 'system.started' AND at < ${before} ORDER BY at DESC LIMIT ${STARTS}`
    ).map((row) => row.at),
  /**
   * The agents, archived ones left out, that reported background work between the two times: from
   * Claude Code's last list of it, or from a Codex agent's first subagent turn.
   */
  reported: async (from: string, before: string): Promise<WorkReport[]> => [
    ...(await sql<WorkReport[]>`SELECT m.task_id, MAX(m.id) AS first
      FROM task_message m JOIN task t ON t.id = m.task_id
      WHERE m.kind = 'sdk' AND m.event = 'background.changed' AND m.created_at >= ${from} AND m.created_at < ${before}
        AND t.archived_at IS NULL
      GROUP BY m.task_id`),
    ...(await sql<WorkReport[]>`SELECT task_id, MIN(id) AS first FROM task_message
      WHERE task_id IN (SELECT id FROM task WHERE runtime = 'codex' AND archived_at IS NULL)
        AND created_at >= ${from} AND created_at < ${before} AND kind = 'sdk' AND ${CODEX_CHILD}
      GROUP BY task_id`),
  ],
  /** The agent's reports of background work from row `first` on, oldest first. */
  rows: async (taskId: string, first: number, before: string): Promise<ReportRow[]> => [
    ...(await sql<ReportRow[]>`SELECT id, kind, payload, runtime, created_at FROM task_message
      WHERE task_id = ${taskId} AND id >= ${first} AND created_at < ${before} AND kind = 'sdk'
        AND (${LISTED} OR ${CODEX_CHILD})
      ORDER BY id`),
  ],
  /** Whether the user or Seti ended the agent's process on its own after `at`, work and all. */
  endedAfter: async (taskId: string, at: string): Promise<boolean> =>
    (
      await sql`SELECT 1 FROM audit_event WHERE subject_id = ${taskId} AND at > ${at}
        AND (kind = ANY(${[...ENDED_BY]})
          OR (kind = 'task.access_changed' AND (detail::json ->> 'host_network') = 'false'))
        LIMIT 1`
    ).length > 0,
  /**
   * Whether the agent heard of the work row `report` listed: a notice of it, or a turn since the
   * start `restarted` that followed the row, null when none did.
   */
  heard: async (taskId: string, report: number, restarted: string | null): Promise<boolean> =>
    (
      await sql`SELECT 1 FROM task_message WHERE task_id = ${taskId} AND id > ${report}
        AND ((kind = 'input' AND (payload::json ->> 'kind') = 'work_stopped')
          OR (kind = 'prompt' AND created_at >= ${restarted}::text))
        LIMIT 1`
    ).length > 0,
}
