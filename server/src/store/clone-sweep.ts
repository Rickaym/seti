import { now, sql } from '../db.js'

/** What a nightly prune of Docker records as why, so the next week's prune knows when it ran. */
export const DOCKER_WHY = 'docker unused'

/** A folder the clone sweep looked at: when, and since which night it has stayed finished. */
export interface SweepRow {
  path: string
  checked_at: string | null
  finished_night: string | null
  /** When the folder last changed right after the sweep slimmed it, so that change is not news. */
  own_change_ms: number | null
  /** When the sweep slimmed it; null for a slim from before this was kept. */
  slimmed_at: string | null
}

/** What the nightly clean did with one finished clone, /tmp entry, cache or rebuildable folder. */
type SweepAction = 'removed' | 'slimmed' | 'kept' | 'emptied' | 'pruned' | 'cleaned'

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

export const cloneSweep = {
  rows: async (): Promise<Map<string, SweepRow>> => {
    const rows = await sql<SweepRow[]>`SELECT path, checked_at, finished_night, own_change_ms, slimmed_at
      FROM clone_sweep`
    return new Map(rows.map((row) => [row.path, row]))
  },
  checked: async (path: string, at: string): Promise<void> => {
    await sql`INSERT INTO clone_sweep (path, checked_at) VALUES (${path}, ${at})
      ON CONFLICT (path) DO UPDATE SET checked_at = excluded.checked_at`
  },
  finished: async (path: string, night: string, ownChangeMs: number): Promise<void> => {
    await sql`INSERT INTO clone_sweep (path, finished_night, own_change_ms, slimmed_at)
      VALUES (${path}, ${night}, ${ownChangeMs}, ${now()})
      ON CONFLICT (path) DO UPDATE SET finished_night = excluded.finished_night,
        own_change_ms = excluded.own_change_ms, slimmed_at = excluded.slimmed_at`
  },
  /** Starts a folder's finished streak over: it was not finished when last looked at. */
  reset: async (path: string): Promise<void> => {
    await sql`UPDATE clone_sweep SET finished_night = NULL, own_change_ms = NULL, slimmed_at = NULL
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
  /** The bytes the nightly clean freed since `since`, by agent; null for folders no agent owns. */
  freedSince: async (since: string): Promise<Map<string | null, number>> => {
    const rows = await sql<{ task_id: string | null; bytes: string | number | null }[]>`SELECT task_id,
        SUM(bytes) AS bytes FROM clone_sweep_result WHERE action <> 'kept' AND at >= ${since} GROUP BY task_id`
    return new Map(rows.map((row) => [row.task_id, Number(row.bytes ?? 0)]))
  },
  /** When the nightly clean last pruned Docker and what it freed; null before its first prune. */
  lastDockerPrune: async (): Promise<{ at: string; freed_bytes: number } | null> => {
    const [row] = await sql<{ at: string; bytes: string | number }[]>`SELECT at, bytes FROM clone_sweep_result
      WHERE action = 'pruned' AND why = ${DOCKER_WHY} ORDER BY at DESC LIMIT 1`
    return row === undefined ? null : { at: row.at, freed_bytes: Number(row.bytes) }
  },
  /** The finished clones the last ended night kept, by agent and why. */
  keptLastNight: async (whys: readonly string[]): Promise<Map<string, { why: string; count: number }[]>> => {
    const rows = await sql<{ task_id: string; why: string; count: string | number }[]>`SELECT r.task_id, r.why,
        COUNT(DISTINCT r.path) AS count FROM clone_sweep_result r
      WHERE r.action = 'kept' AND r.task_id IS NOT NULL AND r.why = ANY(${[...whys]})
        AND r.night = (SELECT MAX(night) FROM storage_sweep_night WHERE ended_at IS NOT NULL)
      GROUP BY r.task_id, r.why ORDER BY r.task_id, r.why`
    const kept = new Map<string, { why: string; count: number }[]>()
    for (const row of rows) {
      kept.set(row.task_id, [...(kept.get(row.task_id) ?? []), { why: row.why, count: Number(row.count) }])
    }
    return kept
  },
}

/** How far each night's run of the nightly clean may go, and whether it ended or was cut. */
export const sweepNights = {
  /**
   * Claims the night's sweep and answers until when it may run: the deadline the night's first
   * start set, so a restart goes on to the same one; null once the night's sweep ended.
   */
  begin: async (night: string, until: string): Promise<string | null> => {
    await sql`INSERT INTO storage_sweep_night (night, run_until) VALUES (${night}, ${until})
      ON CONFLICT (night) DO NOTHING`
    const [row] = await sql<{ run_until: string }[]>`SELECT run_until FROM storage_sweep_night
      WHERE night = ${night} AND ended_at IS NULL`
    return row?.run_until ?? null
  },
  end: async (night: string, cut: boolean): Promise<void> => {
    await sql`UPDATE storage_sweep_night SET ended_at = ${now()}, cut = ${cut} WHERE night = ${night}`
  },
}
