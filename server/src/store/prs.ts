import type { LinkedTask } from '@seti/shared'
import { sql } from '../db.js'

export async function tasksByPrUrl(): Promise<Map<string, LinkedTask[]>> {
  const rows = await sql<(LinkedTask & { pr_url: string })[]>`SELECT t.id, t.title, t.status, p.pr_url
    FROM task_pr p JOIN task t ON t.id = p.task_id
    ORDER BY t.updated_at DESC, t.id, p.linked_at, p.seq`
  const byUrl = new Map<string, LinkedTask[]>()
  for (const { pr_url, ...task } of rows) {
    byUrl.set(pr_url, [...(byUrl.get(pr_url) ?? []), task])
  }
  return byUrl
}

/** PRs linked to an active task, unless GitHub reported them merged or closed after the link. */
export async function linkedPrUrls(): Promise<string[]> {
  const rows = await sql<{ pr_url: string }[]>`SELECT DISTINCT p.pr_url FROM task_pr p JOIN task t ON t.id = p.task_id
    LEFT JOIN pr_watch w ON w.pr_url = p.pr_url
    WHERE t.archived_at IS NULL AND (w.pr_url IS NULL OR w.open = 1 OR p.linked_at > w.checked_at)
    ORDER BY p.pr_url`
  return rows.map((row) => row.pr_url)
}

/** The `owner/repo` of every PR an agent was linked to, on github.com. */
export async function linkedRepos(): Promise<string[]> {
  const rows = await sql<{ repo: string }[]>`SELECT DISTINCT substring(pr_url from
    '^https://github\\.com/([^/]+/[^/]+)/pull/') AS repo FROM task_pr WHERE pr_url LIKE 'https://github.com/%/pull/%'`
  return rows.map((row) => row.repo)
}

/** The archived agents among those with a linked PR. */
export async function archivedLinkedTaskIds(): Promise<Set<string>> {
  const rows = await sql<{ id: string }[]>`SELECT DISTINCT t.id FROM task_pr p JOIN task t ON t.id = p.task_id
    WHERE t.archived_at IS NOT NULL`
  return new Set(rows.map((row) => row.id))
}
