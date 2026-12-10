import { now, sql } from '../db.js'

/** A folder the clone sweep looked at: when, and since which night it has stayed finished. */
export interface SweepRow {
  path: string
  checked_at: string | null
  finished_night: string | null
  /** When the folder last changed right after the sweep slimmed it, so that change is not news. */
  own_change_ms: number | null
}

/** What the sweep did with one finished clone, /tmp entry or cache on one night. */
type SweepAction = 'removed' | 'slimmed' | 'kept' | 'emptied' | 'pruned'

export interface NewSweepResult {
  night: string
  task_id: string | null
  path: string
  action: SweepAction
  /** Why it was finished (merged, closed, idle), or the short reason it was kept. */
  why: string
  bytes: number
  folders: number
  reason: string
}

/** One agent's results of one night by action and why, as the dream log sums them. */
export interface SweepSum {
  night: string
  task_id: string | null
  title: string | null
  action: SweepAction
  why: string
  count: number
  bytes: number
}

type RawSum = Omit<SweepSum, 'count' | 'bytes'> & { count: string | number; bytes: string | number | null }

export const cloneSweep = {
  rows: async (): Promise<Map<string, SweepRow>> => {
    const rows = await sql<SweepRow[]>`SELECT path, checked_at, finished_night, own_change_ms FROM clone_sweep`
    return new Map(rows.map((row) => [row.path, row]))
  },
  checked: async (path: string, at: string): Promise<void> => {
    await sql`INSERT INTO clone_sweep (path, checked_at) VALUES (${path}, ${at})
      ON CONFLICT (path) DO UPDATE SET checked_at = excluded.checked_at`
  },
  finished: async (path: string, night: string, ownChangeMs: number): Promise<void> => {
    await sql`INSERT INTO clone_sweep (path, finished_night, own_change_ms) VALUES (${path}, ${night}, ${ownChangeMs})
      ON CONFLICT (path) DO UPDATE SET finished_night = excluded.finished_night,
        own_change_ms = excluded.own_change_ms`
  },
  /** Starts a folder's finished streak over: it was not finished when last looked at. */
  reset: async (path: string): Promise<void> => {
    await sql`UPDATE clone_sweep SET finished_night = NULL, own_change_ms = NULL
      WHERE path = ${path} AND finished_night IS NOT NULL`
  },
  forget: async (paths: readonly string[]): Promise<void> => {
    if (paths.length > 0) {
      await sql`DELETE FROM clone_sweep WHERE path = ANY(${[...paths]})`
    }
  },
  record: async (result: NewSweepResult): Promise<void> => {
    await sql`INSERT INTO clone_sweep_result (night, task_id, path, action, why, bytes, folders, reason, at)
      VALUES (${result.night}, ${result.task_id}, ${result.path}, ${result.action}, ${result.why},
        ${result.bytes}, ${result.folders}, ${result.reason}, ${now()})`
  },
  /** Each night's results on or after `since`, by agent, action and why. */
  sums: async (since: string): Promise<SweepSum[]> =>
    (
      await sql<RawSum[]>`SELECT r.night, r.task_id, t.title, r.action, r.why, COUNT(DISTINCT r.path) AS count,
          SUM(r.bytes) AS bytes
        FROM clone_sweep_result r LEFT JOIN task t ON t.id = r.task_id
        WHERE r.night >= ${since}
        GROUP BY r.night, r.task_id, t.title, r.action, r.why
        ORDER BY r.night DESC, t.title NULLS LAST, r.action, r.why`
    ).map((row) => ({ ...row, count: Number(row.count), bytes: Number(row.bytes ?? 0) })),
  /** The bytes dreams removed since `since`: finished clones, and folders their tidy removed. */
  freedSince: async (since: string): Promise<number> => {
    const [row] = await sql<{ bytes: string | number | null }[]>`SELECT
        (SELECT COALESCE(SUM(bytes), 0) FROM clone_sweep_result WHERE action <> 'kept' AND at >= ${since})
        + (SELECT COALESCE(SUM(bytes), 0) FROM dream_proposal WHERE state = 'removed' AND decided_at >= ${since})
        AS bytes`
    return Number(row?.bytes ?? 0)
  },
  /** Whether any sweep found something to report, which shows the Dreams view. */
  any: async (): Promise<boolean> => {
    const [row] = await sql<{ found: boolean }[]>`SELECT EXISTS (SELECT 1 FROM clone_sweep_result) AS found`
    return row?.found === true
  },
}

/** How far each night's sweep may run, and whether it ended or was cut. */
export const sweepNights = {
  /**
   * Claims the night's sweep and answers until when it may run: the deadline the night's first
   * start set, so a restart goes on to the same one; null once the night's sweep ended.
   */
  begin: async (night: string, until: string): Promise<string | null> => {
    const [row] = await sql<{ clones_until: string }[]>`UPDATE dream_night
      SET clones_until = COALESCE(clones_until, ${until})
      WHERE night = ${night} AND clones_ended_at IS NULL RETURNING clones_until`
    return row?.clones_until ?? null
  },
  end: async (night: string, cut: boolean): Promise<void> => {
    await sql`UPDATE dream_night SET clones_ended_at = ${now()}, clones_cut = ${cut} WHERE night = ${night}`
  },
}
