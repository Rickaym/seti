import { seedCodeAgent } from './support/code-files.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { filesPanel, openFileActions, openViewerFile } from './support/viewer-files.js'

test('Copy contents on a phone copies the whole file from the header menu', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { id } = await seedCodeAgent()
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button', { name: 'Files' }).tap()
  await openViewerFile(page, 'data.json')

  const header = filesPanel(page).getByTestId('viewer-header')
  await expect(header.getByRole('button', { name: 'Copy link' })).toHaveCount(0)
  await expect(header.getByRole('button', { name: 'Copy contents' })).toHaveCount(0)
  await openFileActions(page)
  const copy = page.getByRole('menuitem', { name: 'Copy contents' })
  await expectTouchTarget(copy)
  await expectFitsPhone(page, 'the file header menu with Copy contents')
  await copy.tap()
  await expect(copy).toHaveCount(0)
  await expect.poll(async () => page.evaluate(async () => navigator.clipboard.readText())).toContain('"name"')
})
