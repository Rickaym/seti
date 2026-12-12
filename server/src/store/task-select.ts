import type { Pool } from '../pg.js'

/**
 * Every column a task response reads: the row with its repos, PRs, folders and warm caches, and
 * while it waits for a usage limit or for disk space, that wait.
 */
// eslint-disable-next-line @typescript-eslint/promise-function-async -- a fragment, never awaited
export const taskSelect = (sql: Pool) =>
  sql`SELECT t.*, r.slug AS repo_slug,
  ARRAY(SELECT p.pr_url FROM task_pr p WHERE p.task_id = t.id ORDER BY p.linked_at, p.seq) AS pr_urls,
  COALESCE((SELECT json_agg(json_build_object('id', tr.repo_id, 'slug', x.slug, 'dir', tr.dir, 'worktree',
      EXISTS (SELECT 1 FROM task_worktree w WHERE w.task_id = t.id AND w.dir = tr.dir)) ORDER BY tr.position)
    FROM task_repo tr JOIN repo x ON x.id = tr.repo_id WHERE tr.task_id = t.id), '[]'::json) AS extra_repos,
  EXISTS (SELECT 1 FROM task_worktree w WHERE w.task_id = t.id AND w.dir = t.cwd) AS cwd_worktree,
  COALESCE((SELECT json_agg(w.warm_cache::json ORDER BY w.dir) FROM task_worktree w
    WHERE w.task_id = t.id AND w.warm_cache IS NOT NULL), '[]'::json) AS warm_caches,
  ARRAY(SELECT d.dir FROM task_dir d WHERE d.task_id = t.id AND NOT d.read_only ORDER BY d.seq) AS dirs,
  ARRAY(SELECT d.dir FROM task_dir d WHERE d.task_id = t.id AND d.read_only ORDER BY d.seq) AS read_dirs,
  (SELECT json_build_object('kind', l.kind, 'resets_at', l.resets_at, 'continues_at', l.continue_at,
      'reason', l.reason, 'continues', l.continues)
    FROM limit_wait l WHERE l.task_id = t.id AND t.status = 'waiting') AS limit_wait,
  (SELECT json_build_object('resource', d.resource, 'since', d.since, 'free_bytes', d.free_bytes,
      'floor_bytes', d.floor_bytes, 'messages', json_array_length(d.held::json))
    FROM disk_wait d WHERE d.task_id = t.id AND t.status = 'waiting') AS disk_wait
  FROM task t LEFT JOIN repo r ON r.id = t.repo_id`
