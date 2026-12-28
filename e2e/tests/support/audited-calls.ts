import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import type { PermissionPolicy } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { PERMISSION_PROMPT } from './fake-permission.js'
import { apiData, expect, unique } from './fixtures.js'

const HOUR_MS = 3_600_000
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString()

/** The rule whose saved calls the specs seed, global as the user keeps it. */
export const MERGE_AUDIT = 'GitHub(merge: acme/*)'

interface Seeded {
  agent: string
  did: string
  number: number
  repo: string
  title: string
  branch: string
  state: 'done' | 'failed'
  merged: boolean
  hours: number
}

const MERGES: readonly Seeded[] = [
  {
    agent: 'Checkout retries',
    did: 'Merge acme/web#214',
    number: 214,
    repo: 'acme/web',
    title: 'Retry the checkout call once',
    branch: 'develop',
    state: 'done',
    merged: true,
    hours: 0,
  },
  {
    agent: 'Billing export',
    did: 'Merge acme/api#88',
    number: 88,
    repo: 'acme/api',
    title: 'Export invoices as CSV',
    branch: 'release/2.4',
    state: 'failed',
    merged: false,
    hours: 0,
  },
  {
    agent: 'Search index rebuild with a long title that has to fit a phone',
    did: 'Merge acme/web#209',
    number: 209,
    repo: 'acme/web',
    title: 'Rebuild the index in the background',
    branch: 'develop',
    state: 'done',
    merged: true,
    hours: 30,
  },
]

const prOf = ({ repo, number, title, merged }: Seeded) => ({
  repo,
  number,
  url: `https://github.com/${repo}/pull/${String(number)}`,
  title,
  state: merged ? 'merged' : 'open',
  ci: null,
})

/** Three merges an Audit rule let run, newest first, on two or three days, with the rule itself. */
export async function seedAudited(request: APIRequestContext): Promise<void> {
  await clearAudited(request)
  const added = await request.post('/api/permissions/rules', { data: { behavior: 'audit', rule: MERGE_AUDIT } })
  expect(added.ok(), 'POST the audit rule').toBe(true)
  const db = openSeedDb()
  try {
    for (const merge of MERGES.toReversed()) {
      const task = randomUUID()
      const at = hoursAgo(merge.hours)
      await db.idleTask(task, merge.agent, paths.checkout, at)
      await db.run(
        `INSERT INTO audited_call (id, task_id, task_title, tool_name, call_id, input_hash, summary, plain, prs, branch,
            input, rule, state, created_at, ended_at)
          VALUES (?, ?, ?, 'Bash', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        randomUUID(),
        task,
        merge.agent,
        `toolu_${String(merge.number)}`,
        String(merge.number),
        `gh pr merge ${String(merge.number)} -R ${merge.repo} --squash`,
        JSON.stringify({
          actions: [{ text: merge.did, title: merge.title, quoted: false }],
          others: 0,
          note: null,
          warn: false,
          quick: false,
          message: null,
          sends: false,
          edit: null,
          email: null,
          steps: null,
          accounted: true,
        }),
        JSON.stringify([prOf(merge)]),
        merge.branch,
        JSON.stringify({ command: `gh pr merge ${String(merge.number)} -R ${merge.repo} --squash` }, null, 2),
        MERGE_AUDIT,
        merge.state,
        at,
        at,
      )
    }
  } finally {
    await db.close()
  }
}

/** An idle agent asked to run the permission command, which no built-in rule lets run. */
export async function agentThatDeploys(request: APIRequestContext, title: string): Promise<string> {
  const id = randomUUID()
  const db = openSeedDb()
  try {
    await db.idleTask(id, unique(title), paths.checkout, { at: hoursAgo(1), sandbox: false })
  } finally {
    await db.close()
  }
  const sent = await request.post(`/api/tasks/${id}/messages`, { data: { prompt: `Please ${PERMISSION_PROMPT}` } })
  expect(sent.ok(), 'POST messages').toBe(true)
  return id
}

/** A rule for a branch its repository does not have, and the warning the editor gives for it. */
export const WRONG_BRANCH = 'GitHub(merge: acme/web@production)'
export const WRONG_BRANCH_WARNING =
  'No repository Seti can read in acme/web has the branch production, so this rule matches no merge.'

/** Removes every audited call and Audit rule, so later specs on the worker see none. */
export async function clearAudited(request: APIRequestContext): Promise<void> {
  const db = openSeedDb()
  try {
    await db.run('DELETE FROM task WHERE id IN (SELECT task_id FROM audited_call)')
    await db.run('DELETE FROM audited_call')
  } finally {
    await db.close()
  }
  for (const { id, rule, behavior } of (await apiData<PermissionPolicy>(request, '/permissions')).rules) {
    if (behavior === 'audit' || rule === MERGE_AUDIT || rule === WRONG_BRANCH) {
      await request.delete(`/api/permissions/rules/${String(id)}`)
    }
  }
}

export const reviewList = (page: Page) => page.getByRole('main').getByRole('region', { name: 'To review' })

/** A saved call's row, by what it did. */
export const auditedRow = (page: Page, did: string) => reviewList(page).getByRole('listitem').filter({ hasText: did })

/** The whole page in light and in dark, as `<name>-<scheme>.png`. */
export async function shots(page: Page, name: string, outputPath: (file: string) => string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.screenshot({ path: outputPath(`${name}-${scheme}.png`), animations: 'disabled' })
  }
}
