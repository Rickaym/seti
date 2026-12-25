import type { Page } from '@playwright/test'
import { LONG_TITLE, seedQueuedAnswers, seedQueuedUpdates } from './support/calm-queued.js'
import { edgesOf } from './support/calm-spacing.js'
import { expect, test, unique } from './support/fixtures.js'

const row = (page: Page) => page.getByRole('main').getByTestId('queued-inputs')
const messageBox = (page: Page) => page.getByRole('main').getByTestId('message-box')

async function expectInsideMessageBox(page: Page): Promise<void> {
  const line = await edgesOf(row(page))
  const box = await edgesOf(messageBox(page))
  expect(line.left).toBeGreaterThanOrEqual(box.left - 1)
  expect(line.right).toBeLessThanOrEqual(box.right + 1)
  expect(line.bottom - line.top).toBeLessThanOrEqual(34)
  expect(await row(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
}

test('the queued line stays inside the message box, with the right panel open too', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const id = await seedQueuedUpdates(unique('Calm queued'), 1)
  await page.goto(`/#agents/${id}`)
  await expect(row(page)).toContainText('1 queued')
  await expect(row(page).getByTestId('queued-newest')).toHaveText(LONG_TITLE)
  await expect(row(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expectInsideMessageBox(page)
  await page.getByRole('main').getByRole('button', { name: 'Files' }).first().click()
  await expect(page.getByRole('tab', { name: 'Files' })).toBeVisible()
  await expectInsideMessageBox(page)
  await expect(row(page).getByRole('button', { name: 'Hand over' })).toBeVisible()
  await expect(row(page).getByRole('button', { name: 'Dismiss' })).toBeVisible()
})

test('several queued updates fold to a count that opens a bounded list, and hand over as before', async ({ page }) => {
  const id = await seedQueuedUpdates(unique('Calm queued three'), 3)
  await page.goto(`/#agents/${id}`)
  await expect(row(page)).toContainText('3 queued')
  await expectInsideMessageBox(page)
  await row(page)
    .getByRole('button', { name: /^3 queued/ })
    .click()
  const list = page.getByRole('dialog', { name: 'Queued updates' })
  await expect(list.getByTestId('queued-update')).toHaveCount(3)
  await expect(list.getByTestId('queued-update').first()).toHaveText(LONG_TITLE)
  const { left, right } = await edgesOf(list)
  const viewport = page.viewportSize()
  expect(left).toBeGreaterThanOrEqual(0)
  expect(right).toBeLessThanOrEqual(viewport?.width ?? 0)
  await page.keyboard.press('Escape')
  await row(page).getByRole('button', { name: 'Hand over' }).click()
  await expect(row(page)).toHaveCount(0)
})

test("answers to the agent's question queue with Hand over and no Dismiss", async ({ page }) => {
  const id = await seedQueuedAnswers(unique('Calm queued answers'))
  await page.goto(`/#agents/${id}`)
  await expect(row(page)).toContainText('1 queued')
  await expect(row(page).getByRole('button', { name: 'Hand over' })).toBeVisible()
  await expect(row(page).getByRole('button', { name: 'Dismiss' })).toHaveCount(0)
  await expectInsideMessageBox(page)
})
