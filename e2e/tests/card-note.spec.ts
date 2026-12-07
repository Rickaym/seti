import { emptyCardNotes } from './support/card-notes.js'
import { test } from './support/fixtures.js'

test('empty cards on different settings pages say so in the same muted line', async ({ page }) => {
  await emptyCardNotes(page)
})
