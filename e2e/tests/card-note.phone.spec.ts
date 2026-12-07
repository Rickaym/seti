import { emptyCardNotes } from './support/card-notes.js'
import { test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('empty cards say so in the same muted line on a phone, within the screen', async ({ page }) => {
  await emptyCardNotes(page)
  await expectFitsPhone(page, 'Sign-in')
})
