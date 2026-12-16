import { seedIdleAgent } from './support/agent-chrome.js'
import { expect, test } from './support/fixtures.js'
import { expectFlat } from './support/flat-field.js'

test('on a phone the message box field is flat with the keyboard up, so the box has one rounded edge', async ({
  page,
}) => {
  const id = await seedIdleAgent('Flat field phone agent')
  await page.goto(`/#agents/${id}`)
  const field = page.getByRole('main').getByTestId('message-box').getByRole('combobox', { name: 'Reply' })
  await expect(field).toBeVisible()
  await expectFlat(field, 'empty')
  await field.tap()
  await field.fill('first line\nsecond line\nthird line')
  await expectFlat(field, 'typed with focus')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectFlat(field, 'dark')
})
