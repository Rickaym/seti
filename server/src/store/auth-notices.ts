import type { AuthNoticeKind } from '@seti/shared'
import { sql } from '../db.js'

interface NoticeRow {
  id: string
  at: string
  kind: AuthNoticeKind
  title: string
  body: string
  /** The session whose browser caused it, which does not show it; null for any other. */
  session_id: string | null
}

type NewNotice = Omit<NoticeRow, 'id'>

export const seenRows = {
  /** Remembers a first sign-in: true only for the one caller that added the key. */
  add: async (key: string, at: string): Promise<boolean> =>
    (
      await sql`INSERT INTO auth_seen (key, first_at) VALUES (${key}, ${at}) ON CONFLICT (key) DO NOTHING
      RETURNING key`
    ).length > 0,
}

export const noticeRows = {
  insert: async (row: NewNotice): Promise<void> => {
    await sql`INSERT INTO auth_notice (at, kind, title, body, session_id)
      VALUES (${row.at}, ${row.kind}, ${row.title}, ${row.body}, ${row.session_id})`
  },
  /** Notices since `since`, oldest first, without those the session `except` caused. */
  since: async (since: string, except: string | null): Promise<NoticeRow[]> =>
    sql<NoticeRow[]>`SELECT id::text AS id, at, kind, title, body, session_id FROM auth_notice
      WHERE at > ${since} AND (${except}::text IS NULL OR session_id IS DISTINCT FROM ${except})
      ORDER BY at, id`,
  prune: async (before: string): Promise<void> => {
    await sql`DELETE FROM auth_notice WHERE at <= ${before}`
  },
}
