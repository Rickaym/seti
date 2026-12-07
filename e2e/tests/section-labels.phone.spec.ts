import { test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { expectOneLabelStyle } from './support/section-labels.js'

test('small-capitals labels share one style on a phone, within the screen', async ({ page }) => {
  await expectOneLabelStyle(page)
  await expectFitsPhone(page, 'Draw mod')
})
