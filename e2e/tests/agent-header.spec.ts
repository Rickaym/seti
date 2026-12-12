import { randomUUID } from 'node:crypto'
import type { Locator } from '@playwright/test'
import { expectGroupedSettings } from './support/agent-settings.js'
import { agentHeader } from './support/calm-header.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { expect, test } from './support/fixtures.js'

const TITLE = 'Migrate the dashboard websocket reconnection logic to the exponential backoff helper and retry'
const PRS = 4

async function box(locator: Locator) {
  const found = await locator.boundingBox()
  expect(found, 'bounding box').not.toBeNull()
  return found ?? { x: 0, y: 0, width: 0, height: 0 }
}

test('the title, the current PR and the actions share one row, and the other PRs fold into a count', async ({
  page,
}) => {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, TITLE, paths.checkout, at)
  for (let n = 1; n <= PRS; n += 1) {
    const url = `https://github.com/e2e/dashboard/pull/${String(400 + n)}`
    await db.run(`INSERT INTO task_pr (task_id, pr_url, linked_at, source) VALUES (?, ?, ?, 'user')`, id, url, at)
  }
  await db.close()
  await page.goto(`/#agents/${id}`)
  const header = agentHeader(page)
  const title = header.getByRole('heading', { name: TITLE, level: 2 })
  await expect(title).toBeVisible()
  const prs = header.getByRole('group', { name: 'Pull requests' })
  await expect(prs.locator('[data-pr-chip]')).toHaveCount(1)
  await expect(prs.locator('[data-pr-chip]')).toHaveAccessibleName(/^Pull request dashboard #40\d/)
  const more = prs.getByRole('button', { name: `${String(PRS - 1)} more pull requests` })
  await expect(more).toHaveText(`+${String(PRS - 1)}`)
  expect(await title.evaluate((h) => h.scrollWidth > h.clientWidth)).toBe(true)

  const heading = await box(title)
  const chip = await box(prs.locator('[data-pr-chip]'))
  const actions = await box(header.getByRole('button', { name: 'More actions' }))
  const settings = await box(header.getByRole('button', { name: 'Agent settings' }))
  for (const part of [chip, actions, settings]) {
    const middle = part.y + part.height / 2
    expect(middle).toBeGreaterThan(heading.y)
    expect(middle).toBeLessThan(heading.y + heading.height)
  }
  expect(chip.x, 'the PR follows the title').toBeGreaterThanOrEqual(heading.x + heading.width)
  expect(settings.x, 'the cog ends the row').toBeGreaterThan(actions.x)
  await expect(page.getByRole('main').getByTitle(paths.checkout, { exact: true })).toHaveCount(0)
})

test('agent settings group their rows under section labels with the session actions last', async ({ page }) => {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, 'E2E grouped settings', paths.checkout, new Date().toISOString())
  await db.close()
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).click()
  await expectGroupedSettings(page.getByRole('dialog'))
})

test('header tools stay icons named for readers at any width, and an empty transcript says how to start', async ({
  page,
}) => {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, 'E2E header words', paths.checkout, new Date().toISOString())
  await db.close()
  await page.goto(`/#agents/${id}`)
  const header = agentHeader(page)
  const tools = ['Files', 'Terminal', 'More actions', 'Agent settings']
  const expectIcons = async () => {
    for (const name of tools) {
      const tool = header.getByRole('button', { name, exact: true })
      await expect(tool).toBeVisible()
      expect(await tool.innerText(), name).toBe('')
    }
  }
  await expectIcons()
  await expect(page.getByRole('main').getByRole('region', { name: 'Transcript' })).toContainText(
    "No messages yet. A reply below starts this agent's first turn.",
  )
  await page.setViewportSize({ width: 1100, height: 900 })
  await expectIcons()
})
