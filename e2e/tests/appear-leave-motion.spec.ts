import type { Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { accessCount, motionSeen, probeMotion, requestCards, seedTwoRequests } from './support/appear-leave-motion.js'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { agentList } from './support/frame.js'

const countOf = async (page: Page) => Number(await accessCount(page).textContent())

/** Archives an idle agent from its row, which raises a toast with Undo. */
async function archiveFromRow(page: Page): Promise<void> {
  const title = unique('Toast motion')
  const id = await seedIdleAgent(title)
  await page.goto(`/#agents/${id}`)
  const row = agentList(page).locator(`[data-task-id="${id}"]`)
  await row.hover()
  await agentList(page)
    .getByRole('button', { name: `Archive ${title}`, exact: true })
    .click()
  await expect(toasts(page).filter({ hasText: 'Archived' })).toBeVisible()
}

test('an answered request row folds away, the rows below close up and its count pops', async ({ page }) => {
  await probeMotion(page)
  const title = await seedTwoRequests()
  await page.goto('/#requests')
  await expect(requestCards(page, title)).toHaveCount(2)
  const before = await countOf(page)
  expect((await motionSeen(page)).pops, 'nothing pops on the first draw').toBe(0)

  await requestCards(page, title).first().getByRole('button', { name: 'Deny' }).click()
  await expect(requestCards(page, title)).toHaveCount(1)
  await expect(requestCards(page, title)).toContainText('second.leaving.example.com')
  await expect.poll(async () => countOf(page)).toBe(before - 1)
  const seen = await motionSeen(page)
  expect(seen.leaving, 'the answered card left in place').toContain('card')
  expect(seen.pops, 'the count popped on its new value').toBeGreaterThan(0)
})

test('a toast unfolds into the stack and leaves when dismissed', async ({ page }) => {
  await probeMotion(page)
  await archiveFromRow(page)
  expect((await motionSeen(page)).arrivals, 'the toast unfolded in').toBeGreaterThan(0)

  await toasts(page).filter({ hasText: 'Archived' }).getByRole('button', { name: 'Dismiss' }).click()
  await expect(toasts(page)).toHaveCount(0)
  expect((await motionSeen(page)).leaving, 'the toast left in place').toContain('toast')
})

test('with reduced motion rows, toasts and counts change at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await probeMotion(page)
  const title = await seedTwoRequests()
  await page.goto('/#requests')
  await expect(requestCards(page, title)).toHaveCount(2)
  await requestCards(page, title).first().getByRole('button', { name: 'Deny' }).click()
  await expect(requestCards(page, title)).toHaveCount(1)

  await archiveFromRow(page)
  await toasts(page).filter({ hasText: 'Archived' }).getByRole('button', { name: 'Dismiss' }).click()
  await expect(toasts(page)).toHaveCount(0)
  const seen = await motionSeen(page)
  expect(seen.leaving, 'nothing lingers to leave').toEqual([])
  expect(seen.arrivals, 'nothing unfolds').toBe(0)
  expect(seen.pops, 'no count pops').toBe(0)
})
