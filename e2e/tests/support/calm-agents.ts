import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openSeedDb, type SeedDb } from './db.js'
import { paths } from './env.js'
import { expect } from './fixtures.js'
import { pr, prUrl } from './pr-ci.js'
import { seedTodos } from './row-marks.js'

const SLUG = 'e2e/calm'

/** The agents of one list in every state the Calm sidebar groups, under a prefix to filter by. */
export interface CalmAgents {
  prefix: string
  blocked: string
  asking: string
  running: string
  passing: string
  failing: string
  merged: string
  plain: string
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

/** An idle agent updated `minutes` ago; `update` is a SET clause and its values, if it differs. */
async function agent(db: SeedDb, title: string, minutes: number, update: readonly string[] = []): Promise<string> {
  const id = randomUUID()
  await db.idleTask(id, title, paths.checkout, minutesAgo(minutes))
  const [set, ...values] = update
  if (set !== undefined) {
    await db.run(`UPDATE task SET ${set} WHERE id = ?`, ...values, id)
  }
  return id
}

async function linkPr(db: SeedDb, id: string, number: number, merged: boolean): Promise<void> {
  const url = prUrl(SLUG, number)
  const at = new Date().toISOString()
  await db.run(`INSERT INTO task_pr (task_id, pr_url, linked_at, source) VALUES (?, ?, ?, 'user')`, id, url, at)
  if (merged) {
    await db.run(
      `INSERT INTO pr_watch (pr_url, snapshot, open, checked_at) VALUES (?, ?, 0, ?) ON CONFLICT DO NOTHING`,
      url,
      JSON.stringify({ state: 'merged' }),
      at,
    )
  }
}

/** One agent per state: blocked, asking, running with steps, and idle with PRs in each state. */
export async function seedCalmAgents(): Promise<CalmAgents> {
  const prefix = `Calm ${randomUUID().slice(0, 6)}`
  const db = openSeedDb()
  const name = (title: string) => `${prefix} ${title}`
  const blocked = await agent(db, name('upgrade Postgres'), 2, ['blocked = ?', 'Asks to run terraform apply'])
  const asking = await agent(db, name('flaky cart test'), 6, ['asking = true, unseen = true'])
  const running = await agent(db, name('paginate orders'), 1, ["status = 'running', status_line = ?", 'Editing orders'])
  await seedTodos(db, running, minutesAgo(1))
  const passing = await agent(db, name('retry captures'), 38)
  await linkPr(db, passing, 482, false)
  const failing = await agent(db, name('bump logging'), 52)
  await linkPr(db, failing, 486, false)
  const merged = await agent(db, name('rotate certificates'), 60)
  await linkPr(db, merged, 479, true)
  const plain = await agent(db, name('plain idle'), 70)
  await db.close()
  return { prefix, blocked, asking, running, passing, failing, merged, plain }
}

const FAILING_CHECKS = [
  { name: 'lint', state: 'success' as const, detail: 'success', url: null },
  { name: 'e2e', state: 'failure' as const, detail: 'failure', url: null },
]

/** Answers the PR lookup as GitHub would: #482 passing and #486 failing one check. */
export async function mockCalmPrs(page: Page): Promise<void> {
  const open = [pr(SLUG, 482), pr(SLUG, 486, { ci: 'failure', checks: FAILING_CHECKS })]
  await page.route(/\/api\/prs\/lookup$/, async (route) => {
    const asked = new Set((route.request().postDataJSON() as { urls: string[] }).urls)
    await route.fulfill({ json: { data: { prs: open.filter((item) => asked.has(item.url)), pending: [] }, meta: {} } })
  })
}

/** Narrows the list to one seeding, so counts and order do not depend on other specs' agents. */
export async function filterList(list: Locator, query: string): Promise<void> {
  const field = list.getByRole('searchbox', { name: 'Filter agents' })
  const button = list.getByRole('button', { name: 'Filter agents' })
  if (!(await field.isVisible()) && (await button.isVisible())) {
    await button.click()
  }
  await expect(async () => {
    if (!(await field.isVisible())) {
      await list.page().keyboard.press('Alt+/')
    }
    await expect(field).toBeVisible({ timeout: 1000 })
  }).toPass()
  await field.fill(query)
}

/** The row of an agent in the list, by its id. */
export const rowOf = (list: Locator, id: string) => list.locator(`[data-task-id="${id}"]`).getByRole('button').first()

/** The titles of the rows in a group, top to bottom. */
export const groupTitles = async (group: Locator) =>
  group
    .locator('[data-task-id] [data-row-nav]')
    .evaluateAll((rows) => rows.map((row) => row.querySelector('.truncate')?.textContent ?? ''))

/** Fails when any agent row in the list says a PR number or a check state. */
export async function expectNoPrText(list: Locator): Promise<void> {
  const rows = list.locator('[data-task-id] [data-row-nav]')
  await expect(rows.first()).toBeVisible()
  for (const text of await rows.allTextContents()) {
    expect(text, 'an agent row').not.toMatch(/#\d+|\b(passing|failing|pending|conflicts|merged|closed)\b/)
  }
}

/** Needs you is a plain group: no fold, no box, and a heading styled as Running's, diamond first. */
export async function expectPlainNeedsYou(needsYou: Locator, running: Locator): Promise<void> {
  const heading = needsYou.getByRole('heading')
  await expect(heading).toHaveText(/Needs you\s*2/)
  await expect(heading.locator('[data-glyph="blocked"]')).toBeVisible()
  await expect(needsYou.getByRole('button', { name: /^Needs you/ })).toHaveCount(0)
  await expect(needsYou).toHaveCSS('border-top-width', '0px')
  await expect(needsYou).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const style = (node: Element) => {
    const { color, fontSize, fontWeight } = getComputedStyle(node)
    return { color, fontSize, fontWeight }
  }
  expect(await heading.evaluate(style)).toEqual(await running.getByRole('heading').evaluate(style))
}
