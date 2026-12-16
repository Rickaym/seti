import { expect, test } from './support/fixtures.js'
import { openMarkupTask, sentPrompt } from './support/image-markup.js'
import { attachText, notesDialog, pythonLines } from './support/line-notes.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('a finger taps a line, taps another to run the pick, and the note goes out with the message', async ({ page }) => {
  const id = await openMarkupTask(page)
  await attachText(page, 'retry.py', pythonLines(30), true)
  const open = page.getByRole('button', { name: 'Mark up retry.py' })
  await expectTouchTarget(open, 'Mark up')
  await open.tap()
  const { dialog, line } = notesDialog(page, 'retry.py')
  await expect(line(30)).toBeAttached()
  await expectFitsPhone(page, 'line notes dialog')

  await line(5).tap()
  await line(8).tap()
  const note = dialog.getByRole('textbox', { name: 'Lines 5-8' })
  await note.fill('these never change')
  const add = dialog.getByRole('button', { name: 'Add' })
  await expectTouchTarget(add, 'Add')
  await add.tap()
  await expect(dialog.getByRole('region', { name: 'Notes' }).getByRole('listitem')).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Done' }).tap()

  await expect(page.getByRole('button', { name: 'Mark up retry.py, 1 note' })).toBeVisible()
  await page.getByRole('button', { name: 'Send', exact: true }).tap()
  const sent = await sentPrompt(page, id)
  expect(sent.text).toContain('Notes on retry.py:\n- lines 5-8: these never change')
})
