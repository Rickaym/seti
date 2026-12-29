import { DELEGATE_LIMITS, type WorkerBudget } from '@seti/shared'
import { audit } from './audit.js'
import { sql } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { delegates } from './store/delegates.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** Resolve the same threshold for the user's editor and every attempt to start a worker. */
export async function workerBudget(taskId: string | null): Promise<WorkerBudget> {
  const [row] = await sql<{ fallback: number | null; requested: number | null }[]>`SELECT
    (SELECT usd::float8 FROM worker_budget_settings WHERE id = 1) AS fallback,
    (SELECT usd::float8 FROM task_worker_budget WHERE task_id = ${taskId}) AS requested`
  const fallback = row?.fallback ?? DELEGATE_LIMITS.budgetUsd
  const own = (taskId === null ? row?.fallback : row?.requested) ?? null
  const since = new Date(Date.now() - DAY_MS).toISOString()
  return {
    override: own,
    default_usd: taskId === null ? DELEGATE_LIMITS.budgetUsd : fallback,
    effective: own ?? fallback,
    spent_usd: taskId === null ? null : await delegates.costSince(taskId, since),
  }
}

/** A reset removes only the override. Recorded charges always count against the new limit. */
export async function saveWorkerBudget(taskId: string | null, cap: number | null) {
  refuseDelegates('change worker spending limits')
  const before = await workerBudget(taskId)
  if (taskId === null) {
    if (cap === null) {
      await sql`DELETE FROM worker_budget_settings WHERE id = 1`
    } else {
      await sql`INSERT INTO worker_budget_settings (id, usd) VALUES (1, ${cap})
        ON CONFLICT (id) DO UPDATE SET usd = excluded.usd`
    }
  } else if (cap === null) {
    await sql`DELETE FROM task_worker_budget WHERE task_id = ${taskId}`
  } else {
    await sql`INSERT INTO task_worker_budget (task_id, usd) VALUES (${taskId}, ${cap})
      ON CONFLICT (task_id) DO UPDATE SET usd = excluded.usd`
  }
  const after = await workerBudget(taskId)
  await audit.record({
    actor: 'user',
    kind: taskId === null ? 'system.worker_budget_changed' : 'task.worker_budget_changed',
    subject_type: taskId === null ? 'system' : 'task',
    subject_id: taskId,
    summary: `Set the ${taskId === null ? 'default' : 'agent'} worker budget to $${String(after.effective)} per 24 hours`,
    detail: { was_usd: before.effective, effective_usd: after.effective, override_usd: cap },
  })
  return after
}
