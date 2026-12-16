import { expect, test } from './support/fixtures.js'
import { openMarkupTask, sentPrompt } from './support/image-markup.js'
import { attachText, pythonLines } from './support/line-notes.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('a finger renames a draft file from its chip, and the agent gets it under the new name', async ({ page }) => {
  const id = await openMarkupTask(page)
  await attachText(page, 'notes.txt', pythonLines(3), true)
  const name = page.getByRole('button', { name: 'Rename notes.txt' })
  await expectTouchTarget(page.getByRole('button', { name: 'Drop notes.txt' }), 'Drop')
  await name.tap()
  const field = page.getByRole('textbox', { name: 'New name for notes.txt' })
  await expect(field).toBeFocused()
  await expectFitsPhone(page, 'renaming a draft file')
  await field.fill('backoff.txt')
  await field.press('Enter')
  await expect(page.getByRole('combobox', { name: 'Reply' })).toHaveValue('[backoff.txt]')

  await page.getByRole('button', { name: 'Send', exact: true }).tap()
  const sent = await sentPrompt(page, id)
  expect(sent.attachments?.map((file) => file.name)).toEqual(['backoff.txt'])
})
