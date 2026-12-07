import { expect, test } from './support/fixtures.js'
import { eachSettingsBack } from './support/settings-back.js'

test('detail pages in settings go back to their list with one arrow', async ({ page }) => {
  await eachSettingsBack(page, async (back) => {
    await expect(back).toHaveAttribute('data-size', 'icon-sm')
    await back.click()
  })
})
