import { test } from './support/fixtures.js'
import { expectOneLabelStyle } from './support/section-labels.js'

test('small-capitals labels on different settings pages share one style', async ({ page }) => {
  await expectOneLabelStyle(page)
})
