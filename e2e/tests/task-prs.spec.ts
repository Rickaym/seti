import type { Page } from '@playwright/test'
import type { AuditPage, LinkedPrState, Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { rowOf } from './support/calm-agents.js'
import { agentHeader, openLinkedPrs, pickMore, prChip } from './support/calm-header.js'
import { openSeedDb, type SeedValue } from './support/db.js'
import { apiData, expect, test } from './support/fixtures.js'
import { agentList } from './support/frame.js'

const API_PR = 'https://github.com/e2e/api/pull/5'
const WEB_PR = 'https://github.com/e2e/web/pull/9'

const listRow = (page: Page, id: string) => rowOf(agentList(page), id)
const morePrs = (page: Page) =>
  agentHeader(page)
    .getByRole('group', { name: 'Pull requests', exact: true })
    .getByRole('button', { name: /more pull requests?$/ })

async function linkByUrl(page: Page, url: string): Promise<void> {
  await pickMore(page, 'Link PR')
  const picker = page.getByRole('dialog', { name: 'Link PR' })
  await expect(picker.getByText(/^GitHub gave no PRs: /)).toBeVisible()
  await picker.getByLabel('Pull request URL').fill(url)
  await picker.getByRole('button', { name: 'Link', exact: true }).click()
  await expect(picker).toBeHidden()
}

test('links two pull requests from different repos to one task and unlinks one', async ({ page, request }) => {
  const id = await seedIdleAgent('E2E two PRs')
  await page.goto(`/#agents/${id}`)
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'E2E two PRs' })).toBeVisible()

  await linkByUrl(page, API_PR)
  await linkByUrl(page, WEB_PR)
  const list = await openLinkedPrs(page)
  const api = list.getByRole('listitem', { name: 'Pull request api#5' })
  const web = list.getByRole('listitem', { name: 'Pull request web#9' })
  await expect(api.getByRole('link')).toContainText('No status from GitHub')
  await expect(web).toBeVisible()
  await expect(web.getByRole('link')).toHaveAttribute('href', WEB_PR)
  const listItem = listRow(page, id)
  await expect(listItem).toBeVisible()
  await expect(listItem).not.toContainText('#')
  const linked = async () => (await apiData<Task>(request, `/tasks/${id}`)).pr_urls
  await expect.poll(linked).toEqual([API_PR, WEB_PR])

  await api.getByRole('button', { name: 'Unlink api#5' }).click()
  await expect(api).toBeHidden()
  await expect(web).toBeVisible()
  await expect.poll(linked).toEqual([WEB_PR])

  const audited = async () =>
    (await apiData<AuditPage>(request, `/audit?kind=task&q=${id}&limit=10`)).events.map((e) => [e.kind, e.summary])
  await expect.poll(audited).toEqual([
    ['task.pr_unlinked', 'Unlinked PR e2e/api#5'],
    ['task.pr_linked', 'Linked PR e2e/web#9'],
    ['task.pr_linked', 'Linked PR e2e/api#5'],
  ])
  expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
})

test('folds a long PR list into a list that opens over the header', async ({ page }) => {
  const id = await seedIdleAgent('E2E many PRs')
  const db = openSeedDb()
  const link = async (...values: SeedValue[]) =>
    db.run(`INSERT INTO task_pr (task_id, pr_url, linked_at, source) VALUES (?, ?, ?, 'user')`, ...values)
  for (let n = 1; n <= 7; n += 1) {
    await link(id, `https://github.com/e2e/many/pull/${String(n)}`, `2026-01-01T00:00:0${String(n)}Z`)
  }
  await db.close()
  await page.goto(`/#agents/${id}`)
  const chip = prChip(agentHeader(page))
  await expect(chip).toHaveAccessibleName(/^Pull request many #7/)
  await expect(morePrs(page)).toHaveText('+6')
  await morePrs(page).click()
  const list = page.getByRole('dialog', { name: 'Linked PRs (7)' })
  await expect(list.getByRole('listitem')).toHaveCount(7)
  const first = list.getByRole('listitem').first()
  await expect(first).toHaveAccessibleName('Pull request many#7')
  await expect(first).toContainText('e2e/many#7')
  expect((await first.innerText()).match(/many/g)).toHaveLength(1)
  await expect(chip).toHaveCount(1)
})

test('brings PRs still in flight in front of merged ones', async ({ page }) => {
  const id = await seedIdleAgent('E2E mixed PRs')
  const db = openSeedDb()
  const link = async (...values: SeedValue[]) =>
    db.run(`INSERT INTO task_pr (task_id, pr_url, linked_at, source) VALUES (?, ?, ?, 'user')`, ...values)
  const watch = async (...values: SeedValue[]) =>
    db.run(`INSERT INTO pr_watch (pr_url, snapshot, open, checked_at) VALUES (?, ?, ?, ?)`, ...values)
  const ts = new Date().toISOString()
  for (let n = 1; n <= 6; n += 1) {
    const url = `https://github.com/e2e/mixed/pull/${String(n)}`
    await link(id, url, `2026-01-01T00:00:0${String(n)}Z`)
    const state: LinkedPrState = n <= 4 ? 'merged' : 'open'
    const snapshot = { state, conflicting: false, ci: null, review_ids: [], comment_ids: [] }
    await watch(url, JSON.stringify(snapshot), state === 'open' ? 1 : 0, ts)
  }
  await db.close()
  await page.goto(`/#agents/${id}`)
  await expect(prChip(agentHeader(page))).toHaveAccessibleName(/^Pull request mixed #6/)
  const rows = (await openLinkedPrs(page)).getByRole('listitem')
  await expect(rows).toHaveCount(6)
  await expect(rows.nth(0)).toHaveAccessibleName('Pull request mixed#6')
  await expect(rows.nth(1)).toHaveAccessibleName('Pull request mixed#5')
  await expect(listRow(page, id)).not.toContainText('mixed#')
})

test('shows complete for an idle task once its linked PRs are merged or closed', async ({ page }) => {
  const done = await seedIdleAgent('E2E landed PRs')
  const waiting = await seedIdleAgent('E2E open PR')
  const db = openSeedDb()
  const link = async (...values: SeedValue[]) =>
    db.run(`INSERT INTO task_pr (task_id, pr_url, linked_at, source) VALUES (?, ?, ?, 'user')`, ...values)
  const watch = async (...values: SeedValue[]) =>
    db.run(`INSERT INTO pr_watch (pr_url, snapshot, open, checked_at) VALUES (?, ?, ?, ?)`, ...values)
  const ts = new Date().toISOString()
  const prs: [string, string, LinkedPrState][] = [
    [done, 'https://github.com/e2e/landed/pull/1', 'merged'],
    [done, 'https://github.com/e2e/landed/pull/2', 'closed'],
    [waiting, 'https://github.com/e2e/landed/pull/3', 'open'],
  ]
  for (const [task, url, state] of prs) {
    await link(task, url, ts)
    const snapshot = { state, conflicting: false, ci: null, review_ids: [], comment_ids: [] }
    await watch(url, JSON.stringify(snapshot), state === 'open' ? 1 : 0, ts)
  }
  await db.close()

  await page.goto(`/#agents/${done}`)
  await expect(agentHeader(page).locator('[data-status-mark="complete"]')).toHaveText('Complete')
  await expect(listRow(page, done).getByRole('img', { name: 'complete' })).toBeVisible()
  await expect(listRow(page, waiting).getByRole('img', { name: 'idle' })).toBeVisible()
})

test('the PR chip row holds one count at every width, with no flicker at the boundaries', async ({ page }) => {
  const id = await seedIdleAgent('E2E PR row widths')
  const db = openSeedDb()
  for (const n of [1618, 1619]) {
    await db.run(
      `INSERT INTO task_pr (task_id, pr_url, linked_at, source) VALUES (?, ?, ?, 'user')`,
      id,
      `https://github.com/e2e/voice-bot/pull/${String(n)}`,
      new Date().toISOString(),
    )
  }
  await db.close()
  await page.goto(`/#agents/${id}`)
  await expect(prChip(agentHeader(page))).toHaveAccessibleName(/^Pull request voice-bot #161[89]/)
  await expect(morePrs(page)).toHaveText('+1')

  const steps = await page.evaluate(async () => {
    const line = document.querySelector<HTMLElement>('main [data-testid="agent-header"]')
    if (!line) {
      return []
    }
    const chips = () => {
      const edge = line.getBoundingClientRect().right
      const marks = line.querySelectorAll('[role="group"][aria-label="Pull requests"] > *')
      return [...marks].filter((mark) => {
        const box = mark.getBoundingClientRect()
        return box.width > 0 && box.right <= edge + 0.5
      })
    }
    const frame = async () => new Promise((resolve) => requestAnimationFrame(resolve))
    const watch = async (width: number, frames: number) => {
      line.style.width = `${String(width)}px`
      const counts: number[] = []
      for (let n = 0; n < frames; n += 1) {
        await frame()
        counts.push(chips().length)
      }
      return { width, counts: counts.slice(2) }
    }
    const coarse: { width: number; counts: number[] }[] = []
    for (let width = 1200; width >= 160; width -= 8) {
      coarse.push(await watch(width, 4))
    }
    const fine: { width: number; counts: number[] }[] = []
    for (const [index, step] of coarse.entries()) {
      const next = coarse[index + 1]
      if (next !== undefined && next.counts.at(-1) !== step.counts.at(-1)) {
        for (let width = step.width; width >= next.width; width -= 1) {
          fine.push(await watch(width, 12))
        }
      }
    }
    return [...coarse, ...fine]
  })
  expect([...new Set(steps.flatMap((step) => step.counts))].toSorted((a, b) => a - b)).toEqual([2])
  expect(steps.filter((step) => new Set(step.counts).size > 1)).toEqual([])
  expect((await page.request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
})
