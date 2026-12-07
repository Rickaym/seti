import { eachFilterSelect } from './support/filter-selects.js'
import { test } from './support/fixtures.js'
import { expectTouchTarget } from './support/phone-layout.js'

test('filter selects on settings pages are a finger tall on a phone', async ({ page }) => {
  await eachFilterSelect(page, async (select) => {
    await expectTouchTarget(select)
  })
})
