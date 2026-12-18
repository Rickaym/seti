import { randomUUID } from 'node:crypto'
import type { AnalyticsRecord } from '@seti/shared'
import { sql } from '../db.js'

export interface AnalyticsSettingsRow {
  recording: boolean
  install_id: string
  user_id: string
  /** When the switch last changed: while recording is on, when it turned on. */
  updated_at: string
}

export const analyticsSettings = {
  /** Recording starts off; the row and its random ids are made on first read. */
  get: async (at: string): Promise<AnalyticsSettingsRow> => {
    await sql`INSERT INTO analytics_settings (id, recording, install_id, user_id, updated_at)
      VALUES (1, false, ${randomUUID()}, ${randomUUID()}, ${at}) ON CONFLICT (id) DO NOTHING`
    const [row] = await sql<AnalyticsSettingsRow[]>`SELECT recording, install_id, user_id, updated_at
      FROM analytics_settings WHERE id = 1`
    if (row === undefined) {
      throw new Error('analytics settings row is missing')
    }
    return row
  },
  /** Sets the switch, making the row first when nothing read it yet, so no turn-on is lost. */
  setRecording: async (recording: boolean, at: string): Promise<void> => {
    await sql`INSERT INTO analytics_settings (id, recording, install_id, user_id, updated_at)
      VALUES (1, ${recording}, ${randomUUID()}, ${randomUUID()}, ${at})
      ON CONFLICT (id) DO UPDATE SET recording = excluded.recording, updated_at = excluded.updated_at`
  },
}

export const analyticsEvents = {
  insert: async (records: readonly AnalyticsRecord[]): Promise<void> => {
    if (records.length > 0) {
      await sql`INSERT INTO analytics_event (at, record)
        SELECT e.v ->> 'timestamp', e.v FROM jsonb_array_elements(${JSON.stringify(records)}::text::jsonb)
          WITH ORDINALITY AS e(v, n) ORDER BY e.n`
    }
  },
  /** The newest events, newest first. */
  recent: async (limit: number): Promise<AnalyticsRecord[]> =>
    (await sql<{ record: AnalyticsRecord }[]>`SELECT record FROM analytics_event ORDER BY id DESC LIMIT ${limit}`).map(
      (row) => row.record,
    ),
  count: async (): Promise<number> =>
    (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM analytics_event`).at(0)?.n ?? 0,
  /** Drops events older than `before`. */
  pruneBefore: async (before: string): Promise<void> => {
    await sql`DELETE FROM analytics_event WHERE at < ${before}`
  },
  /** Drops the oldest events beyond the newest `keep`. */
  trimRows: async (keep: number): Promise<void> => {
    await sql`DELETE FROM analytics_event WHERE id <= (
      SELECT id FROM analytics_event ORDER BY id DESC OFFSET ${keep} LIMIT 1)`
  },
  clear: async (): Promise<number> => (await sql`DELETE FROM analytics_event`).count,
}
