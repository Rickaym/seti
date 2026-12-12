import type { RootMoveShape, RootMoveStep } from '@seti/shared'
import type { Db } from '../db.js'
import type { DockerPlan } from '../root-move-docker.js'

/** A stored path or value the move changed: what it was and what it became. */
interface Changed {
  from: string
  to: string
}

/** Everything an undo needs to put the agent back: the steps, the files and rows it changed. */
export interface MoveRecord {
  steps: RootMoveStep[]
  /** The working folder or worktree Seti made and its place in the root; null when the cwd stayed. */
  work: Changed | null
  /** What the move carried into `rw/work`; absent in a record from before worktrees moved. */
  shape?: RootMoveShape | null
  /** A moved worktree's repository and its record of the worktree; absent or null for any other. */
  worktree?: { common: string; record: string } | null
  /** The agent ran in Seti's sandbox when it moved; absent in a record from before that was asked. */
  sandboxed?: boolean
  /** The kind of move, such as `nested cwd`; absent in a record from before kinds were recorded. */
  kind?: string
  /** The agent's own Docker engine before the move; absent or null without Docker. */
  docker?: DockerPlan | null
  /** Git pointer files in the moved working folder, by path in the root, and what they held. */
  pointers: { file: string; before: string }[]
  cwd: Changed
  dirs: Changed[]
  repos: (Changed & { repo_id: string })[]
  /** Worktrees Seti made for the agent, by folder; absent in a record from before they moved. */
  worktrees?: Changed[]
  shares: { id: string; root: Changed; real_path: Changed }[]
  sweep: Changed[]
  /** Folder settings files an agent's session could have written, watched by their path. */
  watch: Changed[]
  /** Dream trash items that go back to a path in the moved folders on Undo. */
  trash: (Changed & { id: number })[]
}

/** The rows of one agent's move: what to rewrite, and how a path or a Files root id changes. */
export interface Rewrite {
  taskId: string
  /** A stored path's new value; a path outside the moved folders comes back unchanged. */
  path: (target: string) => string
  /** A Files root id that names a moved folder, such as a share's, and the id it has now. */
  rootIds: ReadonlyMap<string, string>
}

const changed = (from: string, to: string): Changed => ({ from, to })

const moved = <T extends Changed>(rows: T[]) => rows.filter((each) => each.from !== each.to)

async function rewriteDirs(tx: Db, move: Rewrite): Promise<Pick<MoveRecord, 'dirs' | 'repos' | 'worktrees'>> {
  const dirs = moved(
    (await tx<{ dir: string }[]>`SELECT dir FROM task_dir WHERE task_id = ${move.taskId}`).map(({ dir }) =>
      changed(dir, move.path(dir)),
    ),
  )
  for (const dir of dirs) {
    await tx`UPDATE task_dir SET dir = ${dir.to} WHERE task_id = ${move.taskId} AND dir = ${dir.from}`
  }
  const rows = await tx<{ repo_id: string; dir: string }[]>`SELECT repo_id, dir FROM task_repo
    WHERE task_id = ${move.taskId}`
  const repos = moved(rows.map((row) => ({ repo_id: row.repo_id, ...changed(row.dir, move.path(row.dir)) })))
  for (const repo of repos) {
    await tx`UPDATE task_repo SET dir = ${repo.to} WHERE task_id = ${move.taskId} AND repo_id = ${repo.repo_id}`
  }
  const made = await tx<{ dir: string }[]>`SELECT dir FROM task_worktree WHERE task_id = ${move.taskId}`
  const worktrees = moved(made.map(({ dir }) => changed(dir, move.path(dir))))
  for (const worktree of worktrees) {
    await tx`UPDATE task_worktree SET dir = ${worktree.to} WHERE task_id = ${move.taskId} AND dir = ${worktree.from}`
  }
  return { dirs, repos, worktrees }
}

/** Shares keep serving and following their files: real paths and moved roots' ids rewritten. */
async function rewriteShares(tx: Db, move: Rewrite): Promise<MoveRecord['shares']> {
  const shares = await tx<{ id: string; root: string; real_path: string }[]>`SELECT id, root, real_path FROM share
    WHERE task_id = ${move.taskId}`
  const changes = shares
    .map((share) => ({
      id: share.id,
      root: changed(share.root, move.rootIds.get(share.root) ?? share.root),
      real_path: changed(share.real_path, move.path(share.real_path)),
    }))
    .filter((share) => share.root.from !== share.root.to || share.real_path.from !== share.real_path.to)
  for (const share of changes) {
    await tx`UPDATE share SET real_path = ${share.real_path.to}, root = ${share.root.to} WHERE id = ${share.id}`
  }
  return changes
}

/**
 * Rows keyed by a path in the moved folders: the clone sweep's records (streaks kept), the folder
 * settings files a sandboxed session could have written (still held back), and the dream trash
 * items that go back there on Undo.
 */
async function rewritePaths(tx: Db, move: Rewrite): Promise<Pick<MoveRecord, 'sweep' | 'watch' | 'trash'>> {
  const sweep = moved(
    (await tx<{ path: string }[]>`SELECT path FROM clone_sweep`).map((r) => changed(r.path, move.path(r.path))),
  )
  for (const row of sweep) {
    await tx`UPDATE clone_sweep SET path = ${row.to} WHERE path = ${row.from}`
  }
  const watched = await tx<{ path: string }[]>`SELECT path FROM folder_settings_watch`
  const watch = moved(watched.map((row) => changed(row.path, move.path(row.path))))
  for (const row of watch) {
    await tx`UPDATE folder_settings_watch SET path = ${row.to} WHERE path = ${row.from}`
  }
  const items = await tx<{ id: number; original_path: string }[]>`SELECT id, original_path FROM trash_item
    WHERE task_id = ${move.taskId}`
  const trash = moved(items.map((row) => ({ id: row.id, ...changed(row.original_path, move.path(row.original_path)) })))
  for (const row of trash) {
    await tx`UPDATE trash_item SET original_path = ${row.to} WHERE id = ${row.id}`
  }
  return { sweep, watch, trash }
}

/** Rewrites every row of the agent that names a path in the moved folders; what each was. */
export async function rewriteRows(
  tx: Db,
  move: Rewrite,
): Promise<Pick<MoveRecord, 'dirs' | 'repos' | 'worktrees' | 'shares' | 'sweep' | 'watch' | 'trash'>> {
  return { ...(await rewriteDirs(tx, move)), shares: await rewriteShares(tx, move), ...(await rewritePaths(tx, move)) }
}
