import type { LinkedPrState } from '@seti/shared'
import { now, rowFilter, sql } from '../db.js'
import type { PrSnapshot } from '../pr-events.js'

/** A task a PR's updates go to, and the Agent call of the subagent the PR is linked to, if any. */
export interface PrListener {
  task_id: string
  tool_use_id: string | null
}

/** A task's link to a PR that GitHub last reported merged or closed. */
export interface EndedLink {
  task_id: string
  pr_url: string
  state: Exclude<LinkedPrState, 'open'>
  /** The subagent the PR was linked to as well, if any. */
  tool_use_id: string | null
}

/** A stored transcript row of a task, its payload still JSON text. */
export interface StoredCall {
  task_id: string
  payload: string
  created_at: string
  /** The runtime that wrote it; null on a row the event fill has not reached. */
  runtime?: string | null | undefined
}

/** A PR linked to an agent that is not archived, as the forgotten-PR rule reads it. */
export interface QuietLink {
  task_id: string
  pr_url: string
  linked_at: string
  quiet_until: string | null
  turn_ended_at: string | null
  snapshot: PrSnapshot
}

/** Enough of a task's newest candidate calls to find one that pushed. */
const PUSH_CALLS = 200

/** Each task's linked and dismissed PRs; a PR both linked and dismissed counts as linked. */
const TASK_PRS = sql`SELECT task_id, pr_url, 0 AS dismissed FROM task_pr
  UNION ALL SELECT task_id, pr_url, 1 AS dismissed FROM task_pr_dismissed d
    WHERE NOT EXISTS (SELECT 1 FROM task_pr l WHERE l.task_id = d.task_id AND l.pr_url = d.pr_url)`

export const prWatch = {
  /**
   * PRs linked to at least one active task that takes updates or that the EA watches, unless GitHub
   * reported them merged or closed after they were linked.
   */
  watched: async () =>
    (
      await sql<{ pr_url: string }[]>`SELECT DISTINCT p.pr_url FROM task_pr p JOIN task t ON t.id = p.task_id
        LEFT JOIN pr_watch w ON w.pr_url = p.pr_url
        WHERE t.archived_at IS NULL
          AND (t.input_mode <> 'off' OR EXISTS (SELECT 1 FROM ea_watch e WHERE e.task_id = t.id))
          AND (w.pr_url IS NULL OR w.open = 1 OR p.linked_at > w.checked_at)
        ORDER BY p.pr_url`
    ).map((row) => row.pr_url),
  /** The PRs linked to any of the tasks. */
  linkedTo: async (taskIds: readonly string[]) =>
    (await sql<{ pr_url: string }[]>`SELECT DISTINCT pr_url FROM task_pr WHERE task_id IN ${sql([...taskIds])}`).map(
      (row) => row.pr_url,
    ),
  /** Links to PRs GitHub reported merged or closed after they were linked, which Seti drops. */
  endedLinks: async (): Promise<EndedLink[]> => [
    ...(await sql<EndedLink[]>`SELECT p.task_id, p.pr_url, (w.snapshot::json ->> 'state') AS state, s.tool_use_id
      FROM task_pr p JOIN pr_watch w ON w.pr_url = p.pr_url
      LEFT JOIN subtask_pr s ON s.task_id = p.task_id AND s.pr_url = p.pr_url
      WHERE w.open = 0 AND p.linked_at <= w.checked_at AND (w.snapshot::json ->> 'state') IN ('merged', 'closed')
      ORDER BY p.task_id, p.linked_at, p.seq`),
  ],
  /** Tool calls and results of the tasks linked to the PR, stored between `from` and `to`. */
  calls: async (url: string, from: string, to: string): Promise<StoredCall[]> => [
    ...(await sql<StoredCall[]>`SELECT m.task_id, m.payload, m.created_at, COALESCE(m.runtime, 'claude') AS runtime
      FROM task_message m
      WHERE m.task_id IN (SELECT task_id FROM task_pr WHERE pr_url = ${url}) AND m.kind = 'sdk'
        AND m.created_at >= ${from} AND m.created_at <= ${to}
        AND ${rowFilter.callOrResultText}
      ORDER BY m.id`),
  ],
  /** The task's newest calls that may push or open a PR since its last CI update on `subject`. */
  pushCalls: async (taskId: string, subject: string): Promise<StoredCall[]> => [
    ...(await sql<StoredCall[]>`SELECT m.task_id, m.payload, m.created_at, COALESCE(m.runtime, 'claude') AS runtime
      FROM task_message m
      WHERE m.task_id = ${taskId} AND m.kind = 'sdk' AND ${rowFilter.callText}
        AND (strpos(m.payload, 'push') > 0 OR strpos(m.payload, 'gh pr create') > 0
          OR strpos(m.payload, '/pulls') > 0 OR strpos(m.payload, 'create_pull_request') > 0)
        AND m.id > COALESCE((
          SELECT MAX(i.id) FROM task_message i
          WHERE i.task_id = ${taskId} AND i.kind = 'input' AND (i.payload::json ->> 'source') = 'pr'
            AND (i.payload::json ->> 'subject') = ${subject}
            AND (i.payload::json ->> 'kind') IN ('ci_passed', 'ci_failed')
        ), 0)
      ORDER BY m.id DESC LIMIT ${PUSH_CALLS}`),
  ],
  /** Tasks the EA watches that link this PR. */
  eaWatchers: async (url: string) =>
    (
      await sql<{ task_id: string }[]>`SELECT p.task_id FROM task_pr p JOIN ea_watch e ON e.task_id = p.task_id
        JOIN task t ON t.id = p.task_id
        WHERE p.pr_url = ${url} AND t.archived_at IS NULL ORDER BY p.linked_at, p.seq`
    ).map((row) => row.task_id),
  /** Tasks that take updates from this PR, oldest link first, with the subagent it is linked to. */
  listeners: async (url: string): Promise<PrListener[]> => [
    ...(await sql<PrListener[]>`SELECT p.task_id, s.tool_use_id FROM task_pr p JOIN task t ON t.id = p.task_id
        LEFT JOIN subtask_pr s ON s.task_id = p.task_id AND s.pr_url = p.pr_url
        WHERE p.pr_url = ${url} AND t.input_mode <> 'off' AND t.archived_at IS NULL
        ORDER BY p.linked_at, p.seq`),
  ],
  /**
   * Last polled state of the task's linked PRs by URL, and of the PRs unlinked from it once they
   * merged or closed; PRs never polled are left out.
   */
  taskStates: async (taskId: string): Promise<Record<string, LinkedPrState>> =>
    Object.fromEntries(
      (
        await sql<{ pr_url: string; state: LinkedPrState }[]>`SELECT p.pr_url, (w.snapshot::json ->> 'state') AS state
          FROM (${TASK_PRS}) p JOIN pr_watch w ON w.pr_url = p.pr_url
          WHERE p.task_id = ${taskId} AND (p.dismissed = 0 OR w.open = 0) ORDER BY p.pr_url`
      ).map((row) => [row.pr_url, row.state]),
    ),
  /** The states `taskStates` gives, for every task, by task id. */
  allTaskStates: async (): Promise<Map<string, Record<string, LinkedPrState>>> => {
    const rows = await sql<{ task_id: string; pr_url: string; state: LinkedPrState }[]>`SELECT p.task_id, p.pr_url,
        (w.snapshot::json ->> 'state') AS state
      FROM (${TASK_PRS}) p JOIN pr_watch w ON w.pr_url = p.pr_url
      WHERE p.dismissed = 0 OR w.open = 0 ORDER BY p.task_id, p.pr_url`
    const byTask = new Map<string, Record<string, LinkedPrState>>()
    for (const row of rows) {
      const states = byTask.get(row.task_id) ?? {}
      states[row.pr_url] = row.state
      byTask.set(row.task_id, states)
    }
    return byTask
  },
  /** The polled PRs linked to agents that are not archived, oldest link first. */
  quietLinks: async (): Promise<QuietLink[]> =>
    (
      await sql<(Omit<QuietLink, 'snapshot'> & { snapshot: string })[]>`SELECT p.task_id, p.pr_url, p.linked_at,
          p.quiet_until, t.turn_ended_at, w.snapshot
        FROM task_pr p JOIN task t ON t.id = p.task_id JOIN pr_watch w ON w.pr_url = p.pr_url
        WHERE t.archived_at IS NULL
        ORDER BY p.task_id, p.linked_at, p.seq`
    ).map((row) => ({ ...row, snapshot: JSON.parse(row.snapshot) as PrSnapshot })),
  /** Hides the agent's forgotten PR until `until`; false when the PR is not linked to it. */
  quietUntil: async (taskId: string, url: string, until: string): Promise<boolean> =>
    (await sql`UPDATE task_pr SET quiet_until = ${until} WHERE task_id = ${taskId} AND pr_url = ${url}`).count > 0,
  /** Every PR the observer polled, with its last snapshot as JSON text. */
  allSnapshots: async () => sql<{ pr_url: string; snapshot: string }[]>`SELECT pr_url, snapshot FROM pr_watch`,
  snapshot: async (url: string): Promise<PrSnapshot | undefined> => {
    const [row] = await sql<{ snapshot: string }[]>`SELECT snapshot FROM pr_watch WHERE pr_url = ${url}`
    return row && (JSON.parse(row.snapshot) as PrSnapshot)
  },
  save: async (url: string, snapshot: PrSnapshot) => {
    await sql`INSERT INTO pr_watch (pr_url, snapshot, open, checked_at)
      VALUES (${url}, ${JSON.stringify(snapshot)}, ${snapshot.state === 'open' ? 1 : 0}, ${now()})
      ON CONFLICT (pr_url) DO UPDATE SET snapshot = excluded.snapshot, open = excluded.open,
        checked_at = excluded.checked_at`
  },
}
