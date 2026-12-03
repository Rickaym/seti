import type { FollowedThread } from '@seti/shared'
import { sql } from '../db.js'

const FOLLOW = sql`f.id::int AS id, f.task_id, f.service, f.space, f.container AS channel, f.thread, f.since,
  f.url, f.last_sent_at, f.last_activity_at, f.replies, f.stopped_at, f.stop_reason, f.created_at`

/** A reader's switch, its last read and run, and why its last run failed to read a thread. */
export interface ThreadReaderState {
  enabled: boolean
  read_at: string | null
  /** When it last ran, or when the user last turned it on. */
  ran_at: string | null
  error: string | null
}

const OFF: ThreadReaderState = { enabled: false, read_at: null, ran_at: null, error: null }

/** Services whose followed threads Seti reads itself, each off until the user turns it on. */
export const threadReaders = {
  get: async (service: string): Promise<ThreadReaderState> => {
    const [row] = await sql<ThreadReaderState[]>`SELECT enabled, read_at, ran_at, error
      FROM thread_reader WHERE service = ${service}`
    return row ?? OFF
  },

  /** Turns the reader on or off; turning it on starts its run clock anew. */
  set: async (service: string, enabled: boolean, at: string): Promise<void> => {
    await sql`INSERT INTO thread_reader (service, enabled, ran_at) VALUES (${service}, ${enabled}, ${at})
      ON CONFLICT (service) DO UPDATE SET enabled = excluded.enabled,
        ran_at = CASE WHEN excluded.enabled AND NOT thread_reader.enabled THEN excluded.ran_at
          ELSE thread_reader.ran_at END`
  },

  /** Live follows of a service's threads, the least recently read first. */
  due: async (service: string, limit: number): Promise<FollowedThread[]> =>
    sql<FollowedThread[]>`SELECT ${FOLLOW} FROM thread_follow f JOIN task t ON t.id = f.task_id
      WHERE f.service = ${service} AND f.stopped_at IS NULL AND t.archived_at IS NULL
      ORDER BY f.read_at NULLS FIRST, f.id LIMIT ${limit}`,

  /** Notes a try to read a follow's thread at `at` and why it failed; returns the failure before. */
  read: async (followId: number, at: string, error: string | null): Promise<string | null> => {
    const [row] = await sql<{ before: string | null }[]>`UPDATE thread_follow f
      SET read_at = ${at}, read_error = ${error} FROM thread_follow old
      WHERE f.id = ${followId} AND old.id = f.id RETURNING old.read_error AS before`
    return row?.before ?? null
  },

  /** Notes a run at `at`: whether it read a thread, and the last failure; null when none failed. */
  ran: async (service: string, at: string, read: boolean, error: string | null): Promise<void> => {
    await sql`UPDATE thread_reader SET ran_at = ${at}, error = ${error},
      read_at = CASE WHEN ${read} THEN ${at} ELSE read_at END WHERE service = ${service}`
  },
}
