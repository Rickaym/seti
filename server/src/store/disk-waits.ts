import type { FloorWaiter } from '@seti/shared'
import { sql } from '../db.js'
import type { NextMessage } from '../next-message.js'

/** A message Seti holds for an agent until the disk has room, as it would have gone out. */
export type HeldMessage = Omit<NextMessage, 'interrupted'>

interface WaitRow {
  task_id: string
  since: string
  held: string
}

/** An agent's wait for disk space as stored; `held` lists its messages in the order they came. */
export interface DiskWaitRow {
  task_id: string
  since: string
  held: HeldMessage[]
}

const parsed = (row: WaitRow): DiskWaitRow => ({
  task_id: row.task_id,
  since: row.since,
  held: JSON.parse(row.held) as HeldMessage[],
})

/** Agents waiting for disk space, and whether a disk is under Seti's floor, kept across restarts. */
export const diskWaits = {
  /** Holds one more message for the agent, starting its wait if it had none. */
  hold: async (taskId: string, message: HeldMessage, at: string, room: { free: number; floor: number }) => {
    const one = JSON.stringify([message])
    await sql`INSERT INTO disk_wait (task_id, since, held, free_bytes, floor_bytes)
      VALUES (${taskId}, ${at}, ${one}, ${room.free}, ${room.floor})
      ON CONFLICT (task_id) DO UPDATE SET held = (disk_wait.held::jsonb || ${one}::text::jsonb)::text,
        free_bytes = excluded.free_bytes, floor_bytes = excluded.floor_bytes`
  },
  has: async (taskId: string): Promise<boolean> =>
    (await sql`SELECT 1 FROM disk_wait WHERE task_id = ${taskId} AND continued_at IS NULL`).length > 0,
  /** The waiting agents not archived, the longest waiting first, at most `limit`. */
  due: async (limit: number): Promise<DiskWaitRow[]> =>
    (
      await sql<WaitRow[]>`SELECT d.task_id, d.since, d.held FROM disk_wait d JOIN task t ON t.id = d.task_id
        WHERE d.continued_at IS NULL AND t.status = 'waiting' AND t.archived_at IS NULL
        ORDER BY d.since, d.task_id LIMIT ${limit}`
    ).map(parsed),
  /** The waiting agents' names for health, the longest waiting first. */
  waiters: async (): Promise<FloorWaiter[]> =>
    sql<FloorWaiter[]>`SELECT t.id, t.title FROM disk_wait d JOIN task t ON t.id = d.task_id
      WHERE d.continued_at IS NULL AND t.archived_at IS NULL ORDER BY d.since, d.task_id`,
  /** Takes the agent's held messages to send them now; null when another release took them. */
  claim: async (taskId: string, at: string): Promise<DiskWaitRow | null> => {
    const [row] = await sql<WaitRow[]>`UPDATE disk_wait SET continued_at = ${at}
      WHERE task_id = ${taskId} AND continued_at IS NULL RETURNING task_id, since, held`
    return row === undefined ? null : parsed(row)
  },
  /** Keeps the free space the waiting agents show current while the disk stays under its floor. */
  room: async (free: number, floor: number): Promise<void> => {
    await sql`UPDATE disk_wait SET free_bytes = ${free}, floor_bytes = ${floor} WHERE continued_at IS NULL`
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
