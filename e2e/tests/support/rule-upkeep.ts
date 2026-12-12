import { randomUUID } from 'node:crypto'
import type { APIRequestContext } from '@playwright/test'
import type { PermissionPolicy, Task } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { PERMISSION_COMMAND, PERMISSION_PROMPT } from './fake-permission.js'
import { apiData, expect, unique } from './fixtures.js'

const DAY_MS = 86_400_000
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString()

/** Three global rules: one used this week, one unused for 40 days, one never matched in 45. */
interface SeededRules {
  used: string
  unused: string
  never: string
}

export async function seedRules(): Promise<SeededRules> {
  const tag = randomUUID().slice(0, 8)
  const rules = { used: `Bash(pnpm used-${tag})`, unused: `Bash(pnpm unused-${tag})`, never: `Bash(pnpm never-${tag})` }
  const db = openSeedDb()
  const insert = async (rule: string, created: number, hits: number, last: number | null) =>
    db.run(
      'INSERT INTO permission_rule (task_id, behavior, rule, created_at, hits, last_hit_at) VALUES (NULL, ?, ?, ?, ?, ?)',
      'allow',
      rule,
      daysAgo(created),
      hits,
      last === null ? null : daysAgo(last),
    )
  try {
    await insert(rules.used, 90, 12, 3)
    await insert(rules.unused, 90, 4, 40)
    await insert(rules.never, 45, 0, null)
  } finally {
    await db.close()
  }
  return rules
}

/** Removes the seeded rules still there, so later specs on the worker see none of them. */
export async function removeSeededRules(request: APIRequestContext, rules: SeededRules): Promise<void> {
  const texts = new Set(Object.values(rules))
  for (const rule of (await apiData<PermissionPolicy>(request, '/permissions')).rules) {
    if (texts.has(rule.rule)) {
      await request.delete(`/api/permissions/rules/${String(rule.id)}`)
    }
  }
}

/** The narrowest rule of the fake agent's permission command. */
export const NARROW_RULE = `Bash(${PERMISSION_COMMAND})`

/**
 * An idle agent whose user allowed its permission command three times, then asked it again; the
 * fourth request waits.
 */
export async function agentAllowedThrice(request: APIRequestContext, title: string): Promise<string> {
  const id = randomUUID()
  const db = openSeedDb()
  try {
    await db.idleTask(id, unique(title), paths.checkout, { at: daysAgo(1), sandbox: false })
    for (let i = 0; i < 3; i += 1) {
      await db.run(
        `INSERT INTO permission_request (id, task_id, tool_name, summary, input, state, created_at, decided_at, shape)
          VALUES (?, ?, 'Bash', ?, '{}', 'allowed', ?, ?, ?)`,
        randomUUID(),
        id,
        PERMISSION_COMMAND,
        daysAgo(1),
        daysAgo(1),
        NARROW_RULE,
      )
    }
  } finally {
    await db.close()
  }
  const sent = await request.post(`/api/tasks/${id}/messages`, { data: { prompt: `Please ${PERMISSION_PROMPT}` } })
  expect(sent.ok(), 'POST messages').toBe(true)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).not.toBeNull()
  return id
}
