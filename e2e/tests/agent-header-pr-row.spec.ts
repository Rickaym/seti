import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { expect, test } from './support/fixtures.js'
import { openInGrid } from './support/grid.js'

const PR = 'https://github.com/e2e/dashboard/pull/431'

async function seedAgent(title: string, prs: readonly string[], status: string | null = null): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, title, paths.checkout, at)
  for (const url of prs) {
    await db.run(`INSERT INTO task_pr (task_id, pr_url, linked_at, source) VALUES (?, ?, ?, 'user')`, id, url, at)
  }
  if (status !== null) {
    await db.run(`UPDATE task SET status_line = ? WHERE id = ?`, status, id)
  }
  await db.close()
  return id
}

/** The desktop agent header: the rule-topped block that holds the agent's title. */
const detailHeader = (page: Page, title: string) =>
  page
    .getByRole('main')
    .getByRole('heading', { name: title, level: 2 })
    .locator('xpath=ancestor::div[contains(@class,"agent-rule")][1]')

/** The header's content height over its first row's: zero when the header is one row tall. */
async function extraRows(header: Locator): Promise<number> {
  return header.evaluate((node) => {
    const style = getComputedStyle(node)
    const inner = node.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom)
    const first = node.firstElementChild
    return first === null ? inner : Math.round(inner - first.getBoundingClientRect().height)
  })
}

async function expectLinkPrOpensPicker(page: Page, link: Locator): Promise<void> {
  await link.click()
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Pull request URL' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('an agent with no PRs has a one-row header with Link PR among its actions', async ({ page }) => {
  const title = 'E2E header without PRs'
  await page.goto(`/#agents/${await seedAgent(title, [])}`)
  const header = detailHeader(page, title)
  await expect(header).toBeVisible()
  await expect(header.getByRole('group', { name: /^Pull request / })).toHaveCount(0)
  expect(await extraRows(header)).toBe(0)
  const link = header.getByRole('button', { name: 'Link PR' })
  await expect(link).toHaveCount(1)
  const [heading, button] = await Promise.all([
    header.getByRole('heading', { level: 2 }).boundingBox(),
    link.boundingBox(),
  ])
  expect(heading).not.toBeNull()
  expect(button).not.toBeNull()
  if (heading !== null && button !== null) {
    const middle = button.y + button.height / 2
    expect(middle).toBeGreaterThan(heading.y)
    expect(middle).toBeLessThan(heading.y + heading.height)
  }
  await expectLinkPrOpensPicker(page, link)
})

test('a linked PR brings the PR row back with Link PR at its end, and a status alone shows no Link PR', async ({
  page,
}) => {
  const linked = 'E2E header with a PR'
  await page.goto(`/#agents/${await seedAgent(linked, [PR])}`)
  const header = detailHeader(page, linked)
  const chip = header.getByRole('group', { name: 'Pull request dashboard#431' })
  await expect(chip).toBeVisible()
  expect(await extraRows(header)).toBeGreaterThan(0)
  const link = header.getByRole('button', { name: 'Link PR' })
  await expect(link).toHaveCount(1)
  const [chipBox, linkBox] = await Promise.all([chip.boundingBox(), link.boundingBox()])
  expect(linkBox?.x ?? 0).toBeGreaterThan(chipBox?.x ?? 0)
  expect(
    Math.abs((linkBox?.y ?? 0) + (linkBox?.height ?? 0) / 2 - (chipBox?.y ?? 0) - (chipBox?.height ?? 0) / 2),
  ).toBeLessThanOrEqual(2)
  await expectLinkPrOpensPicker(page, link)

  const noted = 'E2E header with a status'
  await page.goto(`/#agents/${await seedAgent(noted, [], 'Waiting on CI')}`)
  const statusHeader = detailHeader(page, noted)
  await expect(statusHeader.getByTestId('status-line')).toHaveText('Waiting on CI')
  expect(await extraRows(statusHeader)).toBeGreaterThan(0)
  await expect(statusHeader.getByRole('button', { name: 'Link PR' })).toHaveCount(1)
  await expect(statusHeader.getByRole('group', { name: /^Pull request / })).toHaveCount(0)
})

test('a framed agent with no PRs has a one-row header, and Link PR opens the picker', async ({ page }) => {
  const bare = 'E2E framed without PRs'
  const linked = 'E2E framed with a PR'
  const bareId = await seedAgent(bare, [])
  const linkedId = await seedAgent(linked, [PR])
  await page.goto(`/#agents/${bareId}`)
  await expect(page.getByRole('main').getByRole('heading', { name: bare, level: 2 })).toBeVisible()
  await openInGrid(page)
  const headers = page.getByTestId('agent-header')
  await expect(headers.filter({ hasText: bare })).toBeVisible()
  await page.goto(`/#agents/${linkedId}`)
  await expect(headers).toHaveCount(2)
  const bareHeader = headers.filter({ hasText: bare })
  const linkedHeader = headers.filter({ hasText: linked })
  await expect(linkedHeader.getByRole('group', { name: 'Pull request dashboard#431' })).toBeVisible()
  expect(await extraRows(linkedHeader)).toBeGreaterThan(0)
  await expect(bareHeader.getByRole('group', { name: /^Pull request / })).toHaveCount(0)
  expect(await extraRows(bareHeader)).toBe(0)
  await expectLinkPrOpensPicker(page, bareHeader.getByRole('button', { name: 'Link PR' }))
})
