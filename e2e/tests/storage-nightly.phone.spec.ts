import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectSwitchTarget } from './support/phone-layout.js'
import { seedNightlyClean } from './support/storage-nightly.js'
import { storageRow } from './support/storage.js'

test("on a phone, Storage's nightly clean totals, an agent's line and its switch fit the screen", async ({ page }) => {
  const title = unique('Phone cloner')
  await seedNightlyClean(title)
  await page.goto('/#settings/storage')

  await expect(page.getByRole('region', { name: 'Totals' })).toContainText(/Nightly clean freed [\d.]+ GB this week/)
  const nightly = page
    .getByRole('region', { name: 'Automatic clean' })
    .getByRole('switch', { name: 'Nightly clean', exact: true })
  await nightly.scrollIntoViewIfNeeded()
  await expectSwitchTarget(nightly)
  const row = await storageRow(page, title)
  await row.scrollIntoViewIfNeeded()
  await expect(row).toContainText('nightly clean freed 40.0 GB this week')
  await expect(row).toContainText('kept 1 finished clone last night')
  await expect(row.getByText('2 stale')).toBeVisible()
  await expectSwitchTarget(row.getByRole('switch', { name: `Nightly clean for ${title}` }))
  await expectFitsPhone(page, 'the Storage page with the nightly clean')
  await page.screenshot({ path: test.info().outputPath('storage-nightly-phone.png'), fullPage: true })
})
