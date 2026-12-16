import { STORAGE_SCHEDULE_DEFAULTS, type ScheduleIdleDays, type StorageSchedule } from '@seti/shared'
import { now, sql } from '../db.js'

interface SettingsRow {
  auto_clean: boolean
  idle_days: ScheduleIdleDays
  nightly: boolean
  last_run_at: string | null
  last_freed_bytes: number | null
}

/** The automatic clean's switch, its idle days and what its last run freed. */
export const storageSettings = {
  get: async (): Promise<StorageSchedule> => {
    const [row] = await sql<SettingsRow[]>`SELECT auto_clean, idle_days, nightly, last_run_at, last_freed_bytes
      FROM storage_settings WHERE id = 1`
    return row === undefined
      ? STORAGE_SCHEDULE_DEFAULTS
      : {
          enabled: row.auto_clean,
          idle_days: row.idle_days,
          nightly: row.nightly,
          last_run_at: row.last_run_at,
          last_freed_bytes: row.last_freed_bytes,
        }
  },
  set: async (input: Pick<StorageSchedule, 'enabled' | 'idle_days' | 'nightly'>): Promise<void> => {
    await sql`INSERT INTO storage_settings (id, auto_clean, idle_days, nightly, updated_at)
      VALUES (1, ${input.enabled}, ${input.idle_days}, ${input.nightly}, ${now()})
      ON CONFLICT (id) DO UPDATE SET auto_clean = excluded.auto_clean, idle_days = excluded.idle_days,
        nightly = excluded.nightly, updated_at = excluded.updated_at`
  },
  ran: async (at: string, freed: number): Promise<void> => {
    await sql`INSERT INTO storage_settings (id, last_run_at, last_freed_bytes, updated_at)
      VALUES (1, ${at}, ${freed}, ${at})
      ON CONFLICT (id) DO UPDATE SET last_run_at = excluded.last_run_at,
        last_freed_bytes = excluded.last_freed_bytes`
  },
}

/** Agents and workspaces the nightly clean leaves out; both are in unless switched out. */
export const nightlyCleanOff = {
  get: async (): Promise<{ tasks: Set<string>; workspaces: Set<string> }> => {
    const rows = await sql<{ task_id: string | null; workspace_id: string | null }[]>`
      SELECT task_id, workspace_id FROM storage_clean_off`
    return {
      tasks: new Set(rows.flatMap((row) => (row.task_id === null ? [] : [row.task_id]))),
      workspaces: new Set(rows.flatMap((row) => (row.workspace_id === null ? [] : [row.workspace_id]))),
    }
  },
  setTask: async (taskId: string, on: boolean): Promise<void> => {
    await (on
      ? sql`DELETE FROM storage_clean_off WHERE task_id = ${taskId}`
      : sql`INSERT INTO storage_clean_off (task_id, created_at) VALUES (${taskId}, ${now()}) ON CONFLICT DO NOTHING`)
  },
  setWorkspace: async (workspaceId: string, on: boolean): Promise<void> => {
    await (on
      ? sql`DELETE FROM storage_clean_off WHERE workspace_id = ${workspaceId}`
      : sql`INSERT INTO storage_clean_off (workspace_id, created_at) VALUES (${workspaceId}, ${now()})
          ON CONFLICT DO NOTHING`)
  },
}
