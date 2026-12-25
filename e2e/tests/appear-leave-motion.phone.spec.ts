import type { Page } from '@playwright/test'
import { accessCount, motionSeen, probeMotion, requestCards, seedTwoRequests } from './support/appear-leave-motion.js'
import { armed, expect, test } from './support/fixtures.js'
import { archiveBurst, topLine } from './support/notices-phone.js'

const countOf = async (page: Page) => Number(await accessCount(page).textContent())

/** Archives one agent from its row, whose passing notice shows in the top line; taps its Undo. */
async function archiveThenUndo(page: Page): Promise<void> {
  await archiveBurst(page, 1)
  await expect(topLine(page)).toContainText('Archived')
  await (await armed(topLine(page).getByRole('button', { name: 'Undo' }))).tap()
  await expect(page.locator('[data-notice-line]')).toHaveCount(0)
}

test('a phone sees an answered request row fold away and its count pop', async ({ page }) => {
  await probeMotion(page)
  const title = await seedTwoRequests()
  await page.goto('/#requests')
  await expect(requestCards(page, title)).toHaveCount(2)
  const before = await countOf(page)

  await requestCards(page, title).first().getByRole('button', { name: 'Deny' }).tap()
  await expect(requestCards(page, title)).toHaveCount(1)
  await expect.poll(async () => countOf(page)).toBe(before - 1)
  const seen = await motionSeen(page)
  expect(seen.leaving, 'the answered card left in place').toContain('card')
  expect(seen.pops, 'the count popped on its new value').toBeGreaterThan(0)
})

test("a phone's passing notice fades in at the top and fades out when acted on", async ({ page }) => {
  await probeMotion(page)
  await archiveThenUndo(page)
  const seen = await motionSeen(page)
  expect(seen.lineAnimations, 'the line faded in and out').toBeGreaterThanOrEqual(2)
  expect(seen.leaving, 'the line left in place').toContain('line')
})

test('with reduced motion a phone changes rows, the notice line and counts at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await probeMotion(page)
  const title = await seedTwoRequests()
  await page.goto('/#requests')
  await expect(requestCards(page, title)).toHaveCount(2)
  await requestCards(page, title).first().getByRole('button', { name: 'Deny' }).tap()
  await expect(requestCards(page, title)).toHaveCount(1)

  await archiveThenUndo(page)
  const seen = await motionSeen(page)
  expect(seen.leaving, 'nothing lingers to leave').toEqual([])
  expect(seen.lineAnimations, 'the line neither fades in nor out').toBe(0)
  expect(seen.pops, 'no count pops').toBe(0)
})
