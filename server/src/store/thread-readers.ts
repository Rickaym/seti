import type { FollowedThread } from '@seti/shared'
import { sql } from '../db.js'

const FOLLOW = sql`f.id::int AS id, f.task_id, f.service, f.space, f.container AS channel, f.thread, f.since,
  f.url, f.last_sent_at, f.last_activity_at, f.replies, f.stopped_at, f.stop_reason, f.created_at`

/** Services whose followed threads Seti reads itself, each off until the user turns it on. */
export const threadReaders = {
  get: async (service: string): Promise<{ enabled: boolean; read_at: string | null }> => {
    const [row] = await sql<{ enabled: boolean; read_at: string | null }[]>`SELECT enabled, read_at
      FROM thread_reader WHERE service = ${service}`
    return row ?? { enabled: false, read_at: null }
  },

  set: async (service: string, enabled: boolean): Promise<void> => {
    await sql`INSERT INTO thread_reader (service, enabled) VALUES (${service}, ${enabled})
      ON CONFLICT (service) DO UPDATE SET enabled = excluded.enabled`
  },

  /** Live follows of a service's threads, the least recently read first. */
  due: async (service: string, limit: number): Promise<FollowedThread[]> =>
    sql<FollowedThread[]>`SELECT ${FOLLOW} FROM thread_follow f JOIN task t ON t.id = f.task_id
      WHERE f.service = ${service} AND f.stopped_at IS NULL AND t.archived_at IS NULL
      ORDER BY f.read_at NULLS FIRST, f.id LIMIT ${limit}`,

  /** Notes that Seti read a follow's thread, and the service's threads, at `at`. */
  read: async (service: string, followId: number, at: string): Promise<void> => {
    await sql`UPDATE thread_follow SET read_at = ${at} WHERE id = ${followId}`
    await sql`UPDATE thread_reader SET read_at = ${at} WHERE service = ${service}`
  },
}
