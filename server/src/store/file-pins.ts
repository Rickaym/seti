import { sql } from '../db.js'

/** One file pinned at the top of an agent's Files, as stored. */
export interface FilePinRow {
  id: number
  task_id: string
  root: string
  path: string
  pinned_at: string
  seen_at: string
}

interface NewFilePin {
  task_id: string
  root: string
  path: string
  at: string
}

/** Files pinned per agent, oldest pin first, so a new pin lands last. */
export const filePins = {
  of: async (taskId: string): Promise<FilePinRow[]> =>
    sql<FilePinRow[]>`SELECT * FROM task_file_pin WHERE task_id = ${taskId} ORDER BY id`,
  get: async (taskId: string, id: number): Promise<FilePinRow | undefined> =>
    (await sql<FilePinRow[]>`SELECT * FROM task_file_pin WHERE task_id = ${taskId} AND id = ${id}`).at(0),
  at: async (taskId: string, root: string, path: string): Promise<FilePinRow | undefined> =>
    (
      await sql<FilePinRow[]>`SELECT * FROM task_file_pin
        WHERE task_id = ${taskId} AND root = ${root} AND path = ${path}`
    ).at(0),
  /** Adds the pin while the agent has fewer than `max`; undefined when it is full or already pinned. */
  add: async (pin: NewFilePin, max: number): Promise<FilePinRow | undefined> =>
    (
      await sql<FilePinRow[]>`INSERT INTO task_file_pin (task_id, root, path, pinned_at, seen_at)
        SELECT ${pin.task_id}, ${pin.root}, ${pin.path}, ${pin.at}, ${pin.at}
        WHERE (SELECT count(*) FROM task_file_pin WHERE task_id = ${pin.task_id}) < ${max}
        ON CONFLICT (task_id, root, path) DO NOTHING RETURNING *`
    ).at(0),
  remove: async (taskId: string, id: number): Promise<boolean> =>
    (await sql`DELETE FROM task_file_pin WHERE task_id = ${taskId} AND id = ${id} RETURNING id`).length > 0,
  seen: async (taskId: string, id: number, at: string): Promise<boolean> => {
    const rows =
      await sql`UPDATE task_file_pin SET seen_at = ${at} WHERE task_id = ${taskId} AND id = ${id} RETURNING id`
    return rows.length > 0
  },
}
