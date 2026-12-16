import type { TrashItem } from '@seti/shared'
import { now, sql } from '../db.js'

type TrashRow = Omit<TrashItem, 'bytes'> & { bytes: number | string; trash_path: string; kind: string; meta: unknown }

const toTrash = ({ trash_path: _path, kind: _kind, meta: _meta, ...row }: TrashRow): TrashItem => ({
  ...row,
  bytes: Number(row.bytes),
})

export const trashItems = {
  /** An item with where it lies. */
  get: async (id: number) => {
    const [row] = await sql<TrashRow[]>`SELECT * FROM trash_item WHERE id = ${id}`
    return row && { item: toTrash(row), trashPath: row.trash_path }
  },
  /** Items still in the trash, newest first. */
  list: async () =>
    (
      await sql<TrashRow[]>`SELECT * FROM trash_item WHERE restored_at IS NULL AND purged_at IS NULL
        ORDER BY id DESC`
    ).map(toTrash),
  /** Items still in the trash whose keep ended before `before`, or put there before `madeBefore`. */
  due: async (before: string | null, madeBefore: string | null = null) =>
    sql<TrashRow[]>`SELECT * FROM trash_item WHERE restored_at IS NULL AND purged_at IS NULL
      AND (${before}::text IS NULL OR purge_after < ${before}
        OR (${madeBefore}::text IS NOT NULL AND created_at < ${madeBefore})) ORDER BY id`,
  /** The bytes the trash holds now. */
  bytes: async (): Promise<number> => {
    const [row] = await sql<{ bytes: string | null }[]>`SELECT SUM(bytes) AS bytes FROM trash_item
      WHERE restored_at IS NULL AND purged_at IS NULL`
    return Number(row?.bytes ?? 0)
  },
  restored: async (id: number): Promise<void> => {
    await sql`UPDATE trash_item SET restored_at = ${now()} WHERE id = ${id}`
  },
  purged: async (id: number): Promise<void> => {
    await sql`UPDATE trash_item SET purged_at = ${now()} WHERE id = ${id}`
  },
}
