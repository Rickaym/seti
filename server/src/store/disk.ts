import type { DiskLevel } from '@seti/shared'
import { sql } from '../db.js'
import type { DiskSample } from '../disk-trend.js'

interface SampleRow {
  at: string
  free_bytes: number
}

/** Free space per disk over the trend window, and when each disk level last notified the user. */
export const diskStore = {
  add: async (disk: string, at: string, free: number, total: number): Promise<void> => {
    await sql`INSERT INTO disk_samples (disk, at, free_bytes, total_bytes)
      VALUES (${disk}, ${at}, ${free}, ${total}) ON CONFLICT (disk, at) DO NOTHING`
  },
  since: async (disk: string, since: string): Promise<DiskSample[]> => {
    const rows = await sql<SampleRow[]>`SELECT at, free_bytes FROM disk_samples
      WHERE disk = ${disk} AND at >= ${since} ORDER BY at`
    return rows.map((row) => ({ at: Date.parse(row.at), free: row.free_bytes }))
  },
  prune: async (before: string): Promise<void> => {
    await sql`DELETE FROM disk_samples WHERE at < ${before}`
  },
  notifiedAt: async (level: DiskLevel): Promise<string | null> => {
    const [row] = await sql<{ notified_at: string }[]>`SELECT notified_at FROM disk_alerts WHERE level = ${level}`
    return row?.notified_at ?? null
  },
  notified: async (level: DiskLevel, at: string): Promise<void> => {
    await sql`INSERT INTO disk_alerts (level, notified_at) VALUES (${level}, ${at})
      ON CONFLICT (level) DO UPDATE SET notified_at = excluded.notified_at`
  },
  /** Where PostgreSQL keeps its data, when this role may read it; null otherwise. */
  postgresDir: async (): Promise<string | null> => {
    try {
      const [row] = await sql<{ setting: string }[]>`SELECT setting FROM pg_settings WHERE name = 'data_directory'`
      return row?.setting ?? null
    } catch {
      return null
    }
  },
}
