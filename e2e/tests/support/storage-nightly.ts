import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

const GB = 1024 ** 3

/** Tonight's nightly clean of a new agent: two clones removed, one slimmed, one kept; an orphan. */
export async function seedNightlyClean(title: string): Promise<void> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  const night = at.slice(0, 10)
  const cwd = path.join(paths.root, `clones-${id.slice(0, 8)}`)
  await db.idleTask(id, title, cwd, at)
  const rows: [string | null, string, string, string, number, string][] = [
    [id, 'issue-1', 'removed', 'merged', 20 * GB, 'PR merged; no trash copy, since its work is on the remote'],
    [id, 'issue-2', 'removed', 'closed', 11 * GB, 'PR closed; no trash copy, since its work is on the remote'],
    [id, 'issue-3', 'slimmed', 'merged', 9 * GB, 'PR merged'],
    [id, 'issue-4', 'kept', 'unsaved work', 0, 'has uncommitted changes'],
    [null, 'old-clone', 'removed', 'idle', 2 * GB, 'no PR, unchanged for 14 days; no trash copy'],
  ]
  for (const [task, name, action, why, bytes, reason] of rows) {
    await db.run(
      `INSERT INTO clone_sweep_result (night, task_id, path, action, why, bytes, folders, reason, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      night,
      task,
      path.join(cwd, `${name}-${id.slice(0, 4)}`),
      action,
      why,
      bytes,
      action === 'slimmed' ? 1 : 0,
      reason,
      at,
    )
  }
  await db.close()
}
