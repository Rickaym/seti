import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { agentHeader, moreRows, pickMore } from './support/calm-header.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { expect, test } from './support/fixtures.js'
import { tileHeader } from './support/frame.js'
import { openInGrid } from './support/grid.js'

const PR = 'https://github.com/e2e/dashboard/pull/431'
const CHIP = /^Pull request dashboard #431/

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

/** Every visible part of the header shares one row: its middle lies within the title's height. */
async function expectOneRow(header: Locator, title: string): Promise<void> {
  const heading = await header.getByRole('heading', { name: title, level: 2 }).boundingBox()
  expect(heading).not.toBeNull()
  const middles = await header.evaluate((root) =>
    [...root.querySelectorAll('button, [data-status-mark]')].flatMap((node) => {
      const box = node.getBoundingClientRect()
      return box.width > 0 && box.height > 0 ? [box.top + box.height / 2] : []
    }),
  )
  expect(middles.length).toBeGreaterThan(0)
  for (const middle of middles) {
    expect(middle).toBeGreaterThan(heading?.y ?? 0)
    expect(middle).toBeLessThan((heading?.y ?? 0) + (heading?.height ?? 0))
  }
}

async function expectPickerOpen(page: Page): Promise<void> {
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Pull request URL' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('an agent with no PRs has a one-row header with Link PR among its actions', async ({ page }) => {
  const title = 'E2E header without PRs'
  await page.goto(`/#agents/${await seedAgent(title, [])}`)
  const header = agentHeader(page)
  await expect(header.getByRole('heading', { name: title, level: 2 })).toBeVisible()
  await expect(header.locator('[data-pr-chip]')).toHaveCount(0)
  await expectOneRow(header, title)
  expect((await moreRows(page)).filter((row) => row === 'Link PR')).toHaveLength(1)
  await pickMore(page, 'Link PR')
  await expectPickerOpen(page)
})

test('a linked PR shows its chip in the header row, whose list starts with Link PR, and a status alone shows none', async ({
  page,
}) => {
  const linked = 'E2E header with a PR'
  await page.goto(`/#agents/${await seedAgent(linked, [PR])}`)
  const header = agentHeader(page)
  const chip = header.getByRole('button', { name: CHIP })
  await expect(chip).toBeVisible()
  await expectOneRow(header, linked)
  await chip.click()
  const list = page.getByRole('dialog', { name: 'Linked PRs (1)' })
  const link = list.getByRole('button', { name: 'Link PR' })
  await expect(link).toHaveCount(1)
  const [linkBox, itemBox] = await Promise.all([link.boundingBox(), list.getByRole('listitem').first().boundingBox()])
  expect(linkBox?.y ?? 0, 'Link PR heads the list').toBeLessThan(itemBox?.y ?? 0)
  await link.click()
  await expect(list.getByRole('textbox', { name: 'Pull request URL' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)

  const noted = 'E2E header with a status'
  await page.goto(`/#agents/${await seedAgent(noted, [], 'Waiting on CI')}`)
  await expect(header.getByTestId('status-line')).toHaveText('Waiting on CI')
  await expectOneRow(header, noted)
  expect(await moreRows(page)).toContain('Link PR')
  await expect(header.locator('[data-pr-chip]')).toHaveCount(0)
})

test('a framed agent with no PRs has a one-row header, and Link PR opens the picker', async ({ page }) => {
  const bare = 'E2E framed without PRs'
  const linked = 'E2E framed with a PR'
  const bareId = await seedAgent(bare, [])
  const linkedId = await seedAgent(linked, [PR])
  await page.goto(`/#agents/${bareId}`)
  await expect(agentHeader(page).getByRole('heading', { name: bare, level: 2 })).toBeVisible()
  await openInGrid(page)
  await expect(page.locator('[data-grid-item]')).toHaveCount(1)
  const headers = page.getByTestId('agent-header')
  await expect(headers.filter({ hasText: bare })).toBeVisible()
  await page.goto(`/#agents/${linkedId}`)
  await expect(headers).toHaveCount(2)
  const tile = (title: string) =>
    page.locator('[data-grid-panel]').filter({ has: page.getByRole('heading', { name: title, level: 2 }) })
  const bareHeader = tileHeader(tile(bare))
  const linkedHeader = tileHeader(tile(linked))
  await expect(linkedHeader.getByRole('button', { name: CHIP })).toBeVisible()
  await expectOneRow(linkedHeader, linked)
  await expect(bareHeader.locator('[data-pr-chip]')).toHaveCount(0)
  await expectOneRow(bareHeader, bare)
  await bareHeader.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menu').getByRole('menuitem', { name: 'Link PR' }).click()
  await expectPickerOpen(page)
})
