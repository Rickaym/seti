import { expect, test } from './support/fixtures.js'
import { openMarkupTask, sentPrompt } from './support/image-markup.js'
import { attachText, landed, pythonLines } from './support/line-notes.js'

const TEXT = pythonLines(3)

test('a draft file takes a new name before sending, which the agent sees and the file is stored as', async ({
  page,
}) => {
  const id = await openMarkupTask(page)
  await attachText(page, 'notes.txt', TEXT, false)
  const reply = page.getByRole('combobox', { name: 'Reply' })
  await expect(reply).toHaveValue('[notes.txt]')

  await page.getByRole('button', { name: 'Rename notes.txt' }).click()
  const field = page.getByRole('textbox', { name: 'New name for notes.txt' })
  await expect(field).toBeFocused()
  await page.keyboard.type('retry loop')
  await expect(field, 'typing replaces the name and keeps the extension').toHaveValue('retry loop.txt')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Rename retry-loop.txt' })).toBeVisible()
  await expect(reply, 'the draft token follows the name').toHaveValue('[retry-loop.txt]')

  await page.getByRole('button', { name: 'Rename retry-loop.txt' }).click()
  await page.keyboard.type('other')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Rename retry-loop.txt' }), 'Esc keeps the name').toBeVisible()

  await page.getByRole('button', { name: 'Rename retry-loop.txt' }).click()
  await page.getByRole('textbox', { name: 'New name for retry-loop.txt' }).fill('src/a.txt')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('A name cannot hold / or \\')
  await page.keyboard.press('Escape')

  await attachText(page, 'other.txt', TEXT, false)
  await page.getByRole('button', { name: 'Rename other.txt' }).click()
  await page.getByRole('textbox', { name: 'New name for other.txt' }).fill('retry-loop.txt')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Rename retry-loop-2.txt' }), 'a taken name is set apart').toBeVisible()

  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const sent = await sentPrompt(page, id)
  expect(sent.attachments?.map((file) => file.name)).toEqual(['retry-loop.txt', 'retry-loop-2.txt'])
  expect(landed(id, 'retry-loop.txt')).toBe(TEXT)
})
