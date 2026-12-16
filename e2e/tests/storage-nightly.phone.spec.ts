import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { seedNightlyClean } from './support/storage-nightly.js'
import { storageRow } from './support/storage.js'

test("on a phone, Storage's nightly clean totals and an agent's freed line fit the screen", async ({ page }) => {
  const title = unique('Phone cloner')
  await seedNightlyClean(title)
  await page.goto('/#settings/storage')

  await expect(page.getByRole('region', { name: 'Totals' })).toContainText(/Nightly clean freed [\d.]+ GB this week/)
  const row = await storageRow(page, title)
  await row.scrollIntoViewIfNeeded()
  await expect(row).toContainText('nightly clean freed 40.0 GB this week')
  await expectFitsPhone(page, 'the Storage page with the nightly clean')
  await page.screenshot({ path: test.info().outputPath('storage-nightly-phone.png'), fullPage: true })
})
