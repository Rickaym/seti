import { expect, test, unique } from './support/fixtures.js'
import { seedNightlyClean } from './support/storage-nightly.js'
import { storageRow } from './support/storage.js'

test("Storage says what the nightly clean freed this week, in total and on each agent's row", async ({ page }) => {
  const title = unique('Ticket cloner')
  await seedNightlyClean(title)
  await page.goto('/#settings/storage')

  await expect(page.getByRole('region', { name: 'Totals' })).toContainText(/Nightly clean freed [\d.]+ GB this week/)
  await expect(await storageRow(page, title)).toContainText('nightly clean freed 40.0 GB this week')
  const card = page.getByRole('region', { name: 'Automatic clean' })
  await expect(card).toContainText('each night between 01:00 and 05:00 finished clones')
  await page.screenshot({ path: test.info().outputPath('storage-nightly.png'), fullPage: true })
})
