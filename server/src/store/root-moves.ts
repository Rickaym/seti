import { sql, transaction, type Db } from '../db.js'

/** A symlink the move left at an old path, to the folder's new place. */
export interface MoveLink {
  path: string
  target: string
}

/** How one agent's move went: done, or stuck when undoing a failed one failed too. */
type MoveState = 'moved' | 'stuck'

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
}

/** What the database records of a move, in the one transaction that makes it count. */
export interface MoveCommit {
  taskId: string
  root: string
  cwd: string
  at: string
  sessionId: string | null
  links: MoveLink[]
  /** A stored path's new value; a path outside the moved folders comes back unchanged. */
  rewrite: (target: string) => string
  /** A Files root id that names a moved folder, such as a share's, and the id it has now. */
  rootIds: ReadonlyMap<string, string>
}

const COLUMNS = sql`task_id, state, root, at, session_id, links, first_turn_at, resumed`

async function rewriteDirs(tx: Db, move: MoveCommit): Promise<void> {
  const dirs = await tx<{ dir: string }[]>`SELECT dir FROM task_dir WHERE task_id = ${move.taskId}`
  for (const { dir } of dirs.filter((row) => move.rewrite(row.dir) !== row.dir)) {
    await tx`UPDATE task_dir SET dir = ${move.rewrite(dir)} WHERE task_id = ${move.taskId} AND dir = ${dir}`
  }
  const repos = await tx<{ repo_id: string; dir: string }[]>`SELECT repo_id, dir FROM task_repo
    WHERE task_id = ${move.taskId}`
  for (const { repo_id: repoId, dir } of repos.filter((row) => move.rewrite(row.dir) !== row.dir)) {
    await tx`UPDATE task_repo SET dir = ${move.rewrite(dir)} WHERE task_id = ${move.taskId} AND repo_id = ${repoId}`
  }
}

/** Shares keep serving and following their files: real paths and moved roots' ids rewritten. */
async function rewriteShares(tx: Db, move: MoveCommit): Promise<void> {
  const shares = await tx<{ id: string; root: string; real_path: string }[]>`SELECT id, root, real_path FROM share
    WHERE task_id = ${move.taskId}`
  for (const share of shares) {
    const real = move.rewrite(share.real_path)
    const root = move.rootIds.get(share.root) ?? share.root
    if (real !== share.real_path || root !== share.root) {
      await tx`UPDATE share SET real_path = ${real}, root = ${root} WHERE id = ${share.id}`
    }
  }
}

/** The clone sweep's records of clones in the moved folders follow them, streaks kept. */
async function rewriteSweep(tx: Db, move: MoveCommit): Promise<void> {
  const rows = await tx<{ path: string }[]>`SELECT path FROM clone_sweep`
  for (const { path } of rows.filter((row) => move.rewrite(row.path) !== row.path)) {
    await tx`UPDATE clone_sweep SET path = ${move.rewrite(path)} WHERE path = ${path}`
  }
}

/** Agents moved from the older layout into a root, and the record that stages further moves. */
export const rootMoves = {
  all: async (): Promise<RootMoveRow[]> => sql<RootMoveRow[]>`SELECT ${COLUMNS} FROM agent_root_move ORDER BY at`,
  get: async (taskId: string): Promise<RootMoveRow | undefined> =>
    (await sql<RootMoveRow[]>`SELECT ${COLUMNS} FROM agent_root_move WHERE task_id = ${taskId}`).at(0),
  /**
   * Makes the move count, all or nothing: the agent's root and working directory, its folders,
   * repos, shares and swept clones at their new paths, and the record of the move. Refuses an
   * agent that has a root by now.
   */
  commit: async (move: MoveCommit): Promise<void> => {
    await transaction(async (tx) => {
      const [task] = await tx<{ root: string | null }[]>`SELECT root FROM task WHERE id = ${move.taskId} FOR UPDATE`
      if (task?.root !== null) {
        throw new Error('the agent is gone or has a root already')
      }
      await tx`UPDATE task SET root = ${move.root}, cwd = ${move.cwd} WHERE id = ${move.taskId}`
      await rewriteDirs(tx, move)
      await rewriteShares(tx, move)
      await rewriteSweep(tx, move)
      await tx`INSERT INTO agent_root_move (task_id, state, root, at, session_id, links)
        VALUES (${move.taskId}, 'moved', ${move.root}, ${move.at}, ${move.sessionId},
          ${sql.json(move.links.map((link) => ({ ...link })))})`
    })
  },
  /** Records a move whose undo failed, with the links it may have left; no move runs after it. */
  stuck: async (taskId: string, root: string, at: string, links: readonly MoveLink[]): Promise<void> => {
    await sql`INSERT INTO agent_root_move (task_id, state, root, at, links)
      VALUES (${taskId}, 'stuck', ${root}, ${at}, ${sql.json(links.map((link) => ({ ...link })))})
      ON CONFLICT (task_id) DO UPDATE SET state = 'stuck', at = excluded.at, links = excluded.links`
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
