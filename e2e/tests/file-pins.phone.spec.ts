import { seedCodeAgent } from './support/code-files.js'
import { listRow, pinnedGroup, pinnedRow } from './support/file-pins.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { filesPanel, openFileActions } from './support/viewer-files.js'

test('on a phone a file pins from its row and unpins from the file menu', async ({ page }) => {
  const { id } = await seedCodeAgent()
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button', { name: 'Files' }).tap()

  const pin = listRow(page, 'app.ts').getByRole('button', { name: 'Pin' })
  await expect(pin).toBeVisible()
  await expectTouchTarget(pin)
  await pin.tap()
  await expect(pinnedRow(page, 'app.ts')).toBeVisible()
  await expectFitsPhone(page, 'the Files panel with a pinned file')

  await pinnedRow(page, 'app.ts')
    .getByRole('button', { name: /app\.ts/ })
    .tap()
  await expect(filesPanel(page).getByRole('region', { name: 'File docs/app.ts' })).toBeVisible()
  await openFileActions(page)
  const unpin = page.getByRole('menuitem', { name: 'Unpin' })
  await expectTouchTarget(unpin)
  await unpin.tap()
  await filesPanel(page).getByRole('button', { name: 'Back to the folder' }).tap()
  await expect(pinnedGroup(page)).toHaveCount(0)
})
