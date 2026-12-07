import { eachFilterSelect } from './support/filter-selects.js'
import { expect, test } from './support/fixtures.js'

test('filter selects on settings pages keep their compact height on a desktop', async ({ page }) => {
  await eachFilterSelect(page, async (select) => {
    expect((await select.boundingBox())?.height).toBe(28)
  })
})
