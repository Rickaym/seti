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

test('a card answered with a tap folds away and the chat stays at its newest line', async ({ page }) => {
  await openWithCards(page, await seedTwoCards())
  await toBottom(page)
  // A tap Playwright thinks obscured scrolls the card to the middle first, which reads as reading up.
  await firstDeny(page).dispatchEvent('click')
  await expect(page.getByRole('main').locator('[data-outcome="denied"]')).toHaveText('Denied')
  await expect(cards(page)).toHaveCount(1)
  await expect.poll(async () => fromBottom(page)).toBeLessThanOrEqual(2)
})

test('a card answered while reading up on the phone leaves the row in view still', async ({ page }) => {
  await openWithCards(page, await seedTwoCards())
  await toBottom(page)
  const { row, top } = await readUp(page)
  await firstDeny(page).dispatchEvent('click')
  await expect(cards(page)).toHaveCount(1)
  expect(Math.abs((await topOf(row)) - top)).toBeLessThanOrEqual(2)
})

test('with reduced motion a tapped card goes at once on the phone', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openWithCards(page, await seedTwoCards())
  const sawLeaving = await watchLeaving(page)
  await firstDeny(page).tap()
  await expect(cards(page)).toHaveCount(1)
  expect(await sawLeaving()).toBe(false)
})
