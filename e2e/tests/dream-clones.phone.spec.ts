import { seedCloneSweep } from './support/dream-clones.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test("on a phone, the Dreams log's clone line and Storage's weekly total fit the screen", async ({ page }) => {
  const title = unique('Phone cloner')
  const { night } = await seedCloneSweep(title)
  await page.goto('/#dreaming.dreams')
  const line = page
    .getByRole('list', { name: `Clones of ${night}` })
    .getByRole('listitem')
    .filter({ hasText: title })
  await expect(line).toContainText('removed 2 finished clones, 31 GB')
  await expect(line).toContainText('kept 1: unsaved work')
  await expectFitsPhone(page, 'the Dreams log with clone lines')
  await page.screenshot({ path: test.info().outputPath('dream-clones-phone.png'), fullPage: true })

  await page.goto('/#settings/storage')
  await expect(page.getByRole('main')).toContainText(/Dreams removed [\d.]+ GB this week/)
  await expectFitsPhone(page, 'the Storage page with dream removals')
  await page.screenshot({ path: test.info().outputPath('storage-dreams-phone.png'), fullPage: true })
})
