import {
  cards,
  firstDeny,
  fromBottom,
  openWithCards,
  readUp,
  seedTwoCards,
  toBottom,
  topOf,
  watchLeaving,
} from './support/card-motion.js'
import { expect, test } from './support/fixtures.js'

test('an answered card shows its outcome, folds away and keeps the chat at its newest line', async ({ page }) => {
  await openWithCards(page, await seedTwoCards())
  await toBottom(page)
  // A click Playwright thinks obscured scrolls the card to the middle first, as if reading up.
  await firstDeny(page).dispatchEvent('click')
  const leaving = page.getByRole('main').locator('[data-leaving]')
  await expect(leaving).toHaveCount(1)
  await expect(leaving).toHaveAttribute('inert', '')
  await expect(leaving.locator('[data-outcome="denied"]')).toHaveText('Denied')
  await expect(cards(page)).toHaveCount(1)
  await expect(cards(page)).toContainText('second.motion.example.com')
  await expect.poll(async () => fromBottom(page)).toBeLessThanOrEqual(2)
})

test('a card answered while the reader is scrolled up leaves the row they read where it was', async ({ page }) => {
  await openWithCards(page, await seedTwoCards())
  await toBottom(page)
  const { row, top } = await readUp(page)
  await firstDeny(page).dispatchEvent('click')
  await expect(cards(page)).toHaveCount(1)
  expect(Math.abs((await topOf(row)) - top)).toBeLessThanOrEqual(2)
})

test('with reduced motion an answered card goes at once, with no fold', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openWithCards(page, await seedTwoCards())
  const sawLeaving = await watchLeaving(page)
  await firstDeny(page).click()
  await expect(cards(page)).toHaveCount(1)
  expect(await sawLeaving()).toBe(false)
})
