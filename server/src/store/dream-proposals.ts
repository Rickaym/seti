import type { DreamCleanup, DreamCleanupKind, DreamCleanupState, TrashItem } from '@seti/shared'
import { now, sql } from '../db.js'

type CleanupRow = Omit<DreamCleanup, 'bytes'> & { bytes: number | string; subject: string | null }
type TrashRow = Omit<TrashItem, 'bytes'> & { bytes: number | string; trash_path: string; kind: string; meta: unknown }

const toCleanup = ({ subject: _subject, ...row }: CleanupRow): DreamCleanup => ({ ...row, bytes: Number(row.bytes) })

/** One thing for a dream's workspace tidy: what, where, why, and how it ended if it did. */
export interface NewCleanup {
  kind: DreamCleanupKind
  target: string
  reason: string
  bytes: number
  state: DreamCleanupState
  detail?: string | null
}

const toTrash = ({ trash_path: _path, kind: _kind, meta: _meta, ...row }: TrashRow): TrashItem => ({
  ...row,
  bytes: Number(row.bytes),
})

/** The most a dream may propose for the trash (`dream_proposals`). */
export const PROPOSALS_PER_DREAM = 10

/** The rows of each dream's workspace tidy, kept in the `dream_proposal` table. */
export const dreamCleanups = {
  add: async (run: { id: number; task_id: string }, input: NewCleanup) => {
    const decided = input.state === 'pending' ? null : now()
    const [row] = await sql<CleanupRow[]>`INSERT INTO dream_proposal
        (run_id, task_id, kind, target, reason, bytes, state, detail, created_at, decided_at)
      VALUES (${run.id}, ${run.task_id}, ${input.kind}, ${input.target}, ${input.reason}, ${input.bytes},
        ${input.state}, ${input.detail ?? null}, ${now()}, ${decided})
      RETURNING *`
    if (row === undefined) {
      throw new Error('The clean-up was not stored')
    }
    return toCleanup(row)
  },
  /** How many things the dream proposed, for its cap. */
  proposedBy: async (runId: number): Promise<number> => {
    const [row] = await sql<{ count: string }[]>`SELECT COUNT(*) AS count FROM dream_proposal
      WHERE run_id = ${runId} AND kind = 'trash'`
    return Number(row?.count ?? 0)
  },
  /** The rows of one dream, oldest first. */
  ofRun: async (runId: number) =>
    (await sql<CleanupRow[]>`SELECT * FROM dream_proposal WHERE run_id = ${runId} ORDER BY id`).map(toCleanup),
  /** The newest rows of one agent's dreams. */
  ofTask: async (taskId: string, limit: number) =>
    (
      await sql<CleanupRow[]>`SELECT * FROM dream_proposal WHERE task_id = ${taskId} ORDER BY id DESC LIMIT ${limit}`
    ).map(toCleanup),
  /** The bytes a night's dreams freed: removed outright or moved into the trash. */
  freedOn: async (night: string): Promise<number> => {
    const [row] = await sql<{ bytes: string | null }[]>`SELECT SUM(p.bytes) AS bytes FROM dream_proposal p
      JOIN dream_run r ON r.id = p.run_id WHERE r.night = ${night} AND p.state IN ('removed', 'trashed')`
    return Number(row?.bytes ?? 0)
  },
  settle: async (id: number, state: Exclude<DreamCleanupState, 'pending'>, detail: string | null, bytes?: number) => {
    const [row] = await sql<CleanupRow[]>`UPDATE dream_proposal SET state = ${state}, detail = ${detail},
        bytes = COALESCE(${bytes ?? null}::bigint, bytes), decided_at = ${now()}
      WHERE id = ${id} AND state = 'pending' RETURNING *`
    return row && toCleanup(row)
  },
}

export const trashItems = {
  add: async (item: Omit<TrashItem, 'id' | 'created_at' | 'restored_at'> & { trash_path: string }) => {
    const [row] = await sql<TrashRow[]>`INSERT INTO trash_item
        (task_id, proposal_id, kind, original_path, trash_path, bytes, created_at, purge_after)
      VALUES (${item.task_id}, ${item.proposal_id}, 'trash', ${item.original_path}, ${item.trash_path},
        ${item.bytes}, ${now()}, ${item.purge_after}) RETURNING *`
    if (row === undefined) {
      throw new Error('The trash item was not stored')
    }
    return toTrash(row)
  },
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
