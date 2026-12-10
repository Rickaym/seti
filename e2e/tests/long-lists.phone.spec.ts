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
import { expectTouchTarget } from './support/phone-layout.js'

test('on a phone a long archived list mounts only the rows in view and scrolls to its end', async ({
  page,
  request,
}) => {
  await longArchivedList(page, await archivedSample(request, unique('Archived phone sample')), LONG)

  await page.goto('/#agents')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'More list actions' }).tap()
  await page.getByRole('menuitemcheckbox', { name: 'Archived' }).tap()
  const list = main.getByLabel('Archived agents')
  const rows = list.locator('[data-task-id]')
  await expect(rows.first()).toContainText('Archived 1')
  await expectTouchTarget(rows.first())
  expect(await rows.count(), 'rows mounted').toBeLessThan(MOUNTED_MAX)

  await list.evaluate((element) => {
    element.parentElement?.scrollTo({ top: element.scrollHeight })
  })
  await expect(list.locator(`[data-task-id="archived-${String(LONG)}"]`)).toBeInViewport()
  expect(await rows.count(), 'rows mounted at the end').toBeLessThan(MOUNTED_MAX)
})

test('on a phone long storage and share lists mount a batch at a time', async ({ page }) => {
  await longStorageList(page, LONG)
  await longShareList(page, LONG)
  await page.goto('/#settings/storage')
  const card = page.getByRole('region', { name: 'Agents' })
  await openCard(card, 'Agents')
  const rows = card.getByRole('list', { name: 'Agents by size' }).getByRole('listitem')
  await expect(rows.first()).toContainText('Stored 1')
  expect(await rows.count(), 'storage rows mounted').toBeLessThan(MOUNTED_MAX)

  await page.goto('/#settings/sharing')
  const shares = page.getByTestId('share-row')
  await expect(shares.first()).toContainText('notes/report-1.md')
  expect(await shares.count(), 'links mounted').toBeLessThan(MOUNTED_MAX)
})
