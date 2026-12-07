import { test } from './support/fixtures.js'
import { expectTouchTarget } from './support/phone-layout.js'
import { eachSettingsBack } from './support/settings-back.js'

test('detail pages in settings go back to their list with one tap on a phone', async ({ page }) => {
  await eachSettingsBack(page, async (back) => {
    await expectTouchTarget(back, 'back arrow', 'both')
    await back.tap()
  })
})
