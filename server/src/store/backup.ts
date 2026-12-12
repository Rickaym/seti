import type { BackupRun } from '@seti/shared'
import { now, sql } from '../db.js'

/** Runs kept for health; older ones go as each new run is recorded. */
const RUNS_KEPT = 200

/** Backup runs, newest last, and the folder the user picked for them. */
export const backupStore = {
  record: async (run: BackupRun): Promise<void> => {
    await sql`INSERT INTO backup_run (at, ok, folder, file, bytes, reason)
      VALUES (${run.at}, ${run.ok}, ${run.folder}, ${run.file}, ${run.bytes}, ${run.reason})`
    await sql`DELETE FROM backup_run WHERE id <= (SELECT MAX(id) FROM backup_run) - ${RUNS_KEPT}`
  },
  lastRun: async (): Promise<BackupRun | null> => {
    const [row] = await sql<BackupRun[]>`SELECT at, ok, folder, file, bytes, reason FROM backup_run
      ORDER BY at DESC, id DESC LIMIT 1`
    return row ?? null
  },
  lastGood: async (): Promise<BackupRun | null> => {
    const [row] = await sql<BackupRun[]>`SELECT at, ok, folder, file, bytes, reason FROM backup_run
      WHERE ok ORDER BY at DESC, id DESC LIMIT 1`
    return row ?? null
  },
  /** The folder the user picked; null keeps the default under Seti's home. */
  folder: async (): Promise<string | null> => {
    const [row] = await sql<{ folder: string | null }[]>`SELECT folder FROM backup_settings WHERE id = 1`
    return row?.folder ?? null
  },
  setFolder: async (folder: string): Promise<void> => {
    await sql`INSERT INTO backup_settings (id, folder, updated_at) VALUES (1, ${folder}, ${now()})
      ON CONFLICT (id) DO UPDATE SET folder = excluded.folder, updated_at = excluded.updated_at`
  },
}
