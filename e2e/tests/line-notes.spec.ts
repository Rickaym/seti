import { expect, test } from './support/fixtures.js'
import { openMarkupTask, sentPrompt } from './support/image-markup.js'
import { attachText, landed, notesDialog, pythonLines } from './support/line-notes.js'

const TEXT = pythonLines(30)

test('notes on lines of a text file go below the message, with the file unchanged', async ({ page }) => {
  const id = await openMarkupTask(page)
  await attachText(page, 'retry.py', TEXT, false)
  await page.getByRole('button', { name: 'Mark up retry.py' }).click()
  const { dialog, line } = notesDialog(page, 'retry.py')
  await expect(line(30)).toBeAttached()

  await line(12).click()
  await line(18).click({ modifiers: ['Shift'] })
  const note = dialog.getByRole('textbox', { name: 'Lines 12-18' })
  await expect(note, 'a pick moves to the note').toBeFocused()
  await note.fill('this retry loop never backs off')
  await note.press('Enter')

  const from = await line(3).boundingBox()
  const to = await line(4).boundingBox()
  await page.mouse.move((from?.x ?? 0) + 30, (from?.y ?? 0) + 4)
  await page.mouse.down()
  await page.mouse.move((to?.x ?? 0) + 30, (to?.y ?? 0) + 4, { steps: 4 })
  await page.mouse.up()
  await dialog.getByRole('textbox', { name: 'Lines 3-4' }).fill('unused')
  await dialog.getByRole('button', { name: 'Add' }).click()

  const notes = dialog.getByRole('region', { name: 'Notes' })
  await expect(notes.getByRole('listitem')).toHaveCount(2)
  await expect(notes.getByRole('listitem').first(), 'notes list in line order').toContainText('Lines 3-4')

  await dialog.getByRole('button', { name: 'Edit the note on lines 12-18' }).click()
  await dialog.getByRole('textbox', { name: 'Lines 12-18' }).fill('this retry loop never backs off; add a delay')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await dialog.getByRole('button', { name: 'Delete the note on lines 3-4' }).click()
  await expect(notes.getByRole('listitem')).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()

  const markup = page.getByRole('button', { name: 'Mark up retry.py, 1 note' })
  await expect(markup).toContainText('1')
  await page.reload()
  await expect(markup, 'notes stay with the draft').toBeVisible()

  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const sent = await sentPrompt(page, id)
  expect(sent.text).toContain('Notes on retry.py:\n- lines 12-18: this retry loop never backs off; add a delay')
  expect(landed(id, 'retry.py'), 'the file goes as it was').toBe(TEXT)
})

test('the keyboard picks lines, Esc drops the pick before the dialog, and Clear all empties it', async ({ page }) => {
  await openMarkupTask(page)
  await attachText(page, 'retry.py', TEXT, false)
  await page.getByRole('button', { name: 'Mark up retry.py' }).click()
  const { dialog, lines } = notesDialog(page, 'retry.py')
  await lines.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Enter')
  const note = dialog.getByRole('textbox', { name: 'Lines 1-3' })
  await expect(note).toBeFocused()
  await note.fill('imports')
  await note.press('Enter')
  await expect(dialog.getByRole('region', { name: 'Notes' }).getByRole('listitem')).toHaveCount(1)

  await lines.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(dialog, 'Esc drops the pick first').toBeVisible()
  await expect(dialog.getByText('Pick a line, or a run of lines, to add a note.')).toBeVisible()

  await dialog.getByRole('button', { name: 'Clear all' }).click()
  await expect(dialog.getByRole('region', { name: 'Notes' })).toBeHidden()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('button', { name: 'Mark up retry.py', exact: true })).toBeVisible()
})
