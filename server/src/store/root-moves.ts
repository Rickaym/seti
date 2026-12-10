import { sql, transaction } from '../db.js'
import { rewriteRows, type MoveRecord, type Rewrite } from './root-move-rows.js'

export type { MoveRecord } from './root-move-rows.js'

/** A symlink the move left at an old path, to the folder's new place. */
export interface MoveLink {
  path: string
  target: string
}

/**
 * Where one agent's move stands: running (or cut off by a stop), done, stuck when taking a failed
 * one back failed too, being taken back (or cut off doing so), or taken back by the operator.
 */
type MoveState = 'moving' | 'moved' | 'stuck' | 'undoing' | 'undone'

export interface RootMoveRow {
  task_id: string
  state: MoveState
  root: string
  at: string
  session_id: string | null
  links: MoveLink[]
  /** When its first turn after the move ended; null until then. */
  first_turn_at: string | null
  /** That turn carried on the session it had before the move; null until then. */
  resumed: boolean | null
  /** What the move changes or changed, for an undo and for start-up recovery. */
  record: MoveRecord | null
  /** When the operator's check of the moved agent last passed; null until then. */
  verified_at: string | null
}

/** What a move starts with: its plan as a record whose rows are not rewritten yet. */
export interface MoveStart {
  taskId: string
  root: string
  at: string
  links: MoveLink[]
  record: MoveRecord
}

/** What the database records when a move counts, in one transaction. */
export interface MoveCommit extends Rewrite {
  root: string
  cwd: string
  at: string
  sessionId: string | null
  pointers: MoveRecord['pointers']
}

const COLUMNS = sql`task_id, state, root, at, session_id, links, first_turn_at, resumed, record, verified_at`

const json = (value: unknown) => sql.json(JSON.parse(JSON.stringify(value)) as Parameters<typeof sql.json>[0])

/** Agents moved from the older layout into a root, and the record that stages further moves. */
export const rootMoves = {
  all: async (): Promise<RootMoveRow[]> => sql<RootMoveRow[]>`SELECT ${COLUMNS} FROM agent_root_move ORDER BY at`,
  get: async (taskId: string): Promise<RootMoveRow | undefined> =>
    (await sql<RootMoveRow[]>`SELECT ${COLUMNS} FROM agent_root_move WHERE task_id = ${taskId}`).at(0),
  /**
   * Records a move as running, with its whole plan, before its first change, so a stop at any
   * point leaves what start-up needs to take it back. Throws when the agent has a move recorded
   * that is not undone; returns whether it had an undone one.
   */
  begin: async (start: MoveStart): Promise<{ wasUndone: boolean }> => {
    const before = (await rootMoves.get(start.taskId))?.state
    const written = await sql`INSERT INTO agent_root_move (task_id, state, root, at, links, record)
      VALUES (${start.taskId}, 'moving', ${start.root}, ${start.at}, ${json(start.links)}, ${json(start.record)})
      ON CONFLICT (task_id) DO UPDATE SET state = 'moving', root = excluded.root, at = excluded.at,
        links = excluded.links, record = excluded.record, session_id = NULL, first_turn_at = NULL, resumed = NULL
      WHERE agent_root_move.state = 'undone'
      RETURNING task_id`
    if (written.length === 0) {
      throw new Error('the agent has a move recorded already')
    }
    return { wasUndone: before === 'undone' }
  },
  /** Keeps the git pointer files as they were, before the move rewrites them. */
  notePointers: async (taskId: string, pointers: MoveRecord['pointers']): Promise<void> => {
    await sql`UPDATE agent_root_move SET record = jsonb_set(record, '{pointers}', ${json(pointers)})
      WHERE task_id = ${taskId} AND state = 'moving'`
  },
  /**
   * Makes the move count, all or nothing: the agent's root and working directory, every row that
   * names a path in the moved folders, and the record with what each was. Refuses an agent that
   * has a root by now or whose move is not running.
   */
  commit: async (move: MoveCommit): Promise<void> => {
    await transaction(async (tx) => {
      const [task] = await tx<{ root: string | null }[]>`SELECT root FROM task WHERE id = ${move.taskId} FOR UPDATE`
      const [row] = await tx<{ record: MoveRecord; state: string }[]>`SELECT record, state FROM agent_root_move
        WHERE task_id = ${move.taskId} FOR UPDATE`
      if (task?.root !== null || row?.state !== 'moving') {
        throw new Error('the agent is gone, has a root already or has no move running')
      }
      await tx`UPDATE task SET root = ${move.root}, cwd = ${move.cwd} WHERE id = ${move.taskId}`
      const record: MoveRecord = { ...row.record, pointers: move.pointers, ...(await rewriteRows(tx, move)) }
      await tx`UPDATE agent_root_move SET state = 'moved', at = ${move.at}, session_id = ${move.sessionId},
        record = ${json(record)} WHERE task_id = ${move.taskId}`
    })
  },
  /** Forgets a move taken back before it counted; an agent undone before stays undone. */
  abandon: async (taskId: string, wasUndone: boolean): Promise<void> => {
    await (wasUndone
      ? sql`UPDATE agent_root_move SET state = 'undone', links = '[]'::jsonb WHERE task_id = ${taskId}
          AND state = 'moving'`
      : sql`DELETE FROM agent_root_move WHERE task_id = ${taskId} AND state = 'moving'`)
  },
  /**
   * Takes a move back in the database, all or nothing: the agent loses its root and every row the
   * move changed gets its old value; the record stays, marked undone, so no sweep moves it again.
   */
  undo: async (taskId: string, record: MoveRecord, back: Omit<Rewrite, 'taskId'>): Promise<void> => {
    await transaction(async (tx) => {
      const [row] = await tx<{ state: string }[]>`SELECT state FROM agent_root_move
        WHERE task_id = ${taskId} FOR UPDATE`
      if (row?.state !== 'undoing') {
        throw new Error('the agent has no move being taken back')
      }
      await tx`UPDATE task SET root = NULL, cwd = ${record.cwd.from} WHERE id = ${taskId}`
      await rewriteRows(tx, { taskId, ...back })
      await tx`UPDATE agent_root_move SET state = 'undone', links = '[]'::jsonb WHERE task_id = ${taskId}`
    })
  },
  /**
   * Marks a move being taken back, with the record its undo follows, before the undo's first
   * change, so start-up finishes an undo a stop cut off; false when the move is not done.
   */
  undoing: async (taskId: string, record: MoveRecord): Promise<boolean> =>
    (
      await sql`UPDATE agent_root_move SET state = 'undoing', record = ${json(record)}
        WHERE task_id = ${taskId} AND state = 'moved'`
    ).count > 0,
  /** Marks a move whose undo took all its own changes back as moved again. */
  stillMoved: async (taskId: string): Promise<void> => {
    await sql`UPDATE agent_root_move SET state = 'moved' WHERE task_id = ${taskId} AND state = 'undoing'`
  },
  /** Records that the operator's check of the moved agent passed. */
  verified: async (taskId: string, at: string): Promise<void> => {
    await sql`UPDATE agent_root_move SET verified_at = ${at} WHERE task_id = ${taskId} AND state = 'moved'`
  },
  /**
   * Records a half-done move taken back from the disk: the rows get their old values when the
   * move had counted, and the agent is marked undone, which the sweep leaves alone.
   */
  rolledBack: async (taskId: string, record: MoveRecord, back: Omit<Rewrite, 'taskId'>): Promise<void> => {
    await transaction(async (tx) => {
      const [task] = await tx<{ root: string | null }[]>`SELECT root FROM task WHERE id = ${taskId} FOR UPDATE`
      if (task !== undefined && task.root !== null) {
        await tx`UPDATE task SET root = NULL, cwd = ${record.cwd.from} WHERE id = ${taskId}`
        await rewriteRows(tx, { taskId, ...back })
      }
      await tx`UPDATE agent_root_move SET state = 'undone', links = '[]'::jsonb WHERE task_id = ${taskId}`
    })
  },
  /** Marks a move or an undo that could not be taken back; no move runs and the agent waits. */
  stuck: async (taskId: string): Promise<void> => {
    await sql`UPDATE agent_root_move SET state = 'stuck' WHERE task_id = ${taskId}`
  },
  /** Records the first turn after the move, once; true when this call recorded it. */
  firstTurn: async (taskId: string, at: string, resumed: boolean): Promise<boolean> =>
    (
      await sql`UPDATE agent_root_move SET first_turn_at = ${at}, resumed = ${resumed}
        WHERE task_id = ${taskId} AND state = 'moved' AND first_turn_at IS NULL AND at < ${at}`
    ).count > 0,
  /** Forgets the links once they are removed. */
  linksRemoved: async (taskId: string): Promise<void> => {
    await sql`UPDATE agent_root_move SET links = '[]'::jsonb WHERE task_id = ${taskId}`
  },
}
