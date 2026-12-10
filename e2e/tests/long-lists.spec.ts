import { expect, test, unique } from './support/fixtures.js'
import {
  archivedSample,
  openCard,
  LONG,
  longArchivedList,
  longShareList,
  longStorageList,
  MOUNTED_MAX,
} from './support/long-lists.js'

test('a long archived list mounts only the rows in view and scrolls to its last agent', async ({ page, request }) => {
  await longArchivedList(page, await archivedSample(request, unique('Archived sample')), LONG)

  await page.goto('/#agents')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'More list actions' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Archived' }).click()
  const list = main.getByLabel('Archived agents')
  const rows = list.locator('[data-task-id]')
  await expect(rows.first()).toContainText('Archived 1')
  expect(await rows.count(), 'rows mounted').toBeLessThan(MOUNTED_MAX)
  await expect(list.getByRole('listitem').first()).toHaveAttribute('aria-setsize', String(LONG))

  await rows.first().focus()
  await page.keyboard.press('End')
  const last = list.locator(`[data-task-id="archived-${String(LONG)}"]`)
  await expect(last).toBeFocused()
  await expect(last).toBeInViewport()
  expect(await rows.count(), 'rows mounted at the end').toBeLessThan(MOUNTED_MAX)
})

test('a long storage list mounts a batch of agents and more as it scrolls', async ({ page }) => {
  await longStorageList(page, LONG)
  await page.goto('/#settings/storage')
  const card = page.getByRole('region', { name: 'Agents' })
  await openCard(card, 'Agents')
  const rows = card.getByRole('list', { name: 'Agents by size' }).getByRole('listitem')
  await expect(rows.first()).toContainText('Stored 1')
  const first = await rows.count()
  expect(first, 'rows mounted').toBeLessThan(MOUNTED_MAX)

  await rows.last().scrollIntoViewIfNeeded()
  await expect.poll(async () => rows.count()).toBeGreaterThan(first)
})

test('a long share list mounts a batch of links and more as it scrolls', async ({ page }) => {
  await longShareList(page, LONG)
  await page.goto('/#settings/sharing')
  const names = page.getByTestId('share-row')
  await expect(names.first()).toContainText('notes/report-1.md')
  const first = await names.count()
  expect(first, 'links mounted').toBeLessThan(MOUNTED_MAX)

  await names.last().scrollIntoViewIfNeeded()
  await expect.poll(async () => names.count()).toBeGreaterThan(first)
})
