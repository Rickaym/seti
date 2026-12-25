import type { Page } from '@playwright/test'
import { seedQueuedAnswers, seedQueuedUpdates } from './support/calm-queued.js'
import { edgesOf } from './support/calm-spacing.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

const row = (page: Page) => page.getByRole('main').getByTestId('queued-inputs')

test('the queued line fits the phone with its actions a finger tall', async ({ page }) => {
  const id = await seedQueuedUpdates(unique('Phone queued'), 3)
  await page.goto(`/#agents/${id}`)
  await expect(row(page)).toContainText('3 queued')
  const line = await edgesOf(row(page))
  const box = await edgesOf(page.getByRole('main').getByTestId('message-box'))
  expect(line.left).toBeGreaterThanOrEqual(box.left - 1)
  expect(line.right).toBeLessThanOrEqual(box.right + 1)
  expect(await row(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await expectTouchTarget(row(page).getByRole('button', { name: 'Hand over' }))
  await expectTouchTarget(row(page).getByRole('button', { name: 'Dismiss' }), 'Dismiss', 'both')
  await expectFitsPhone(page, 'the queued line')

  await row(page)
    .getByRole('button', { name: /^3 queued/ })
    .tap()
  const list = page.getByRole('dialog', { name: 'Queued updates' })
  await expect(list.getByTestId('queued-update')).toHaveCount(3)
  await expectFitsPhone(page, 'the queued list')
})

test('answers alone queue on the phone with Hand over a finger tall and no Dismiss', async ({ page }) => {
  const id = await seedQueuedAnswers(unique('Phone queued answers'))
  await page.goto(`/#agents/${id}`)
  await expect(row(page)).toContainText('1 queued')
  await expectTouchTarget(row(page).getByRole('button', { name: 'Hand over' }))
  await expect(row(page).getByRole('button', { name: 'Dismiss' })).toHaveCount(0)
  await expectFitsPhone(page, 'the queued answers line')
})
