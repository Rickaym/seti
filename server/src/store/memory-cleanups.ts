import { memoryFileOf, type DreamUndoItem } from '@seti/shared'
import { now, sql, type Db } from '../db.js'

/** One agent's clean-up of dream-written notes, as stored. */
export interface MemoryCleanup {
  task_id: string
  title: string
  at: string
  cleaned: number
  own: number
  revisions: number[]
}

/** The reason every revision of a dream carries starts with this. */
export const DREAM_REASON = 'dream '

interface UndoRecord {
  id: number | string
  label: string
  done: boolean
  gone: boolean
}

function undoState(row: UndoRecord): DreamUndoItem['state'] {
  if (row.done) {
    return 'done'
  }
  return row.gone ? 'gone' : 'open'
}

const undoItem = (row: UndoRecord): DreamUndoItem => ({
  kind: 'memory',
  id: Number(row.id),
  label: memoryFileOf(row.label)?.file ?? row.label,
  state: undoState(row),
})

/** The one clean-up per agent of the sensitive lines dreams wrote into its memory. */
export const memoryCleanups = {
  /** Records an agent's clean-up; false when it had one already. */
  record: async (row: Omit<MemoryCleanup, 'title' | 'at'>, db: Db = sql): Promise<boolean> => {
    const rows = await db`INSERT INTO memory_cleanup (task_id, at, cleaned, own, revisions)
      VALUES (${row.task_id}, ${now()}, ${row.cleaned}, ${row.own}, ${sql.json([...row.revisions])})
      ON CONFLICT (task_id) DO NOTHING RETURNING task_id`
    return rows.length > 0
  },
  has: async (taskId: string): Promise<boolean> =>
    (await sql`SELECT 1 FROM memory_cleanup WHERE task_id = ${taskId}`).length > 0,
  /** Unarchived agents with memory a dream changed and no clean-up yet, oldest first. */
  pending: async (): Promise<string[]> =>
    (
      await sql<{ id: string }[]>`SELECT t.id FROM task t WHERE t.archived_at IS NULL
        AND EXISTS (SELECT 1 FROM revision v WHERE v.task_id = t.id AND v.object_type = 'memory_file'
          AND v.actor = 'system' AND v.reason LIKE ${`${DREAM_REASON}%`})
        AND NOT EXISTS (SELECT 1 FROM memory_cleanup c WHERE c.task_id = t.id)
        ORDER BY t.created_at, t.id`
    ).map((row) => row.id),
  /** The clean-ups that found anything, newest first. */
  found: async (): Promise<MemoryCleanup[]> =>
    (
      await sql<(Omit<MemoryCleanup, 'title'> & { title: string | null })[]>`SELECT c.*, t.title
        FROM memory_cleanup c LEFT JOIN task t ON t.id = c.task_id
        WHERE c.cleaned > 0 OR c.own > 0 ORDER BY c.at DESC`
    ).map((row) => ({ ...row, title: row.title ?? row.task_id })),
  /** Undo of each revision: `done` when the user's change came next, `gone` when another did. */
  undo: async (revisions: readonly number[]): Promise<DreamUndoItem[]> =>
    (
      await sql<UndoRecord[]>`SELECT v.id, v.object_id AS label, COALESCE(next.actor = 'user', false) AS done,
          next.actor IS NOT NULL AS gone FROM revision v
        LEFT JOIN LATERAL (SELECT later.actor FROM revision later WHERE later.object_type = v.object_type
          AND later.object_id = v.object_id AND later.id > v.id ORDER BY later.id LIMIT 1) next ON true
        WHERE v.id = ANY(${[...revisions]}) ORDER BY v.id`
    ).map(undoItem),
}
