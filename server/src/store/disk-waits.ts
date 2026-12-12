import type { FloorWaiter, WaitResource } from '@seti/shared'
import { sql } from '../db.js'
import type { NextMessage } from '../next-message.js'

/** A message Seti holds for an agent until there is room, as it would have gone out. */
export type HeldMessage = Omit<NextMessage, 'interrupted'>

/** What a wait waits for, and the free bytes and the level it needs, as its reason line shows. */
export interface WaitRoom {
  resource: WaitResource
  free: number
  floor: number
}

interface WaitRow {
  task_id: string
  since: string
  held: string
  resource: WaitResource
  user_turn: boolean
}

/** An agent's wait for room as stored; `held` lists its messages in the order they came. */
export interface DiskWaitRow {
  task_id: string
  since: string
  held: HeldMessage[]
  resource: WaitResource
  /** The user wrote a message it holds, so it starts before automatic turns. */
  user_turn: boolean
}

const parsed = (row: WaitRow): DiskWaitRow => ({ ...row, held: JSON.parse(row.held) as HeldMessage[] })

/**
 * Agents waiting for disk space or memory, and whether a disk is under Seti's floor, kept across
 * restarts.
 */
export const diskWaits = {
  /**
   * Holds one more message for the agent, starting its wait if it had none; a null room keeps
   * what an existing wait waits for, and `user` marks a message the user wrote.
   */
  hold: async (taskId: string, message: HeldMessage, how: { at: string; room: WaitRoom | null; user: boolean }) => {
    const { at, room, user } = how
    const one = JSON.stringify([message])
    const set = room ?? { resource: 'disk', free: 0, floor: 0 }
    const keep = room === null
    await sql`INSERT INTO disk_wait (task_id, since, held, resource, free_bytes, floor_bytes, user_turn)
      VALUES (${taskId}, ${at}, ${one}, ${set.resource}, ${set.free}, ${set.floor}, ${user})
      ON CONFLICT (task_id) DO UPDATE SET held = (disk_wait.held::jsonb || ${one}::text::jsonb)::text,
        user_turn = disk_wait.user_turn OR excluded.user_turn,
        resource = CASE WHEN ${keep} THEN disk_wait.resource ELSE excluded.resource END,
        free_bytes = CASE WHEN ${keep} THEN disk_wait.free_bytes ELSE excluded.free_bytes END,
        floor_bytes = CASE WHEN ${keep} THEN disk_wait.floor_bytes ELSE excluded.floor_bytes END`
  },
  has: async (taskId: string): Promise<boolean> =>
    (await sql`SELECT 1 FROM disk_wait WHERE task_id = ${taskId} AND continued_at IS NULL`).length > 0,
  /** The waiting agents not archived, user-started first, then the longest waiting, at most `limit`. */
  due: async (limit: number): Promise<DiskWaitRow[]> =>
    (
      await sql<WaitRow[]>`SELECT d.task_id, d.since, d.held, d.resource, d.user_turn
        FROM disk_wait d JOIN task t ON t.id = d.task_id
        WHERE d.continued_at IS NULL AND t.status = 'waiting' AND t.archived_at IS NULL
        ORDER BY d.user_turn DESC, d.since, d.task_id LIMIT ${limit}`
    ).map(parsed),
  /** The agents waiting for one resource, for health, in the order they continue. */
  waiters: async (resource: WaitResource): Promise<FloorWaiter[]> =>
    sql<FloorWaiter[]>`SELECT t.id, t.title FROM disk_wait d JOIN task t ON t.id = d.task_id
      WHERE d.continued_at IS NULL AND t.archived_at IS NULL AND d.resource = ${resource}
      ORDER BY d.user_turn DESC, d.since, d.task_id`,
  /** Takes the agent's held messages to send them now; null when another release took them. */
  claim: async (taskId: string, at: string): Promise<DiskWaitRow | null> => {
    const [row] = await sql<WaitRow[]>`UPDATE disk_wait SET continued_at = ${at}
      WHERE task_id = ${taskId} AND continued_at IS NULL RETURNING task_id, since, held, resource, user_turn`
    return row === undefined ? null : parsed(row)
  },
  /** Every open wait now waits for this room, as its reason line shows while it lasts. */
  room: async (room: WaitRoom): Promise<void> => {
    await sql`UPDATE disk_wait SET resource = ${room.resource}, free_bytes = ${room.free},
      floor_bytes = ${room.floor} WHERE continued_at IS NULL`
  },
  /** Forgets the wait; true when there was one. */
  clear: async (taskId: string): Promise<boolean> =>
    (await sql`DELETE FROM disk_wait WHERE task_id = ${taskId} RETURNING task_id`).length > 0,
  underSince: async (): Promise<string | null> =>
    (await sql<{ under_since: string | null }[]>`SELECT under_since FROM disk_floor WHERE id = 1`).at(0)?.under_since ??
    null,
  setUnder: async (since: string | null): Promise<void> => {
    await sql`UPDATE disk_floor SET under_since = ${since} WHERE id = 1`
  },
}
