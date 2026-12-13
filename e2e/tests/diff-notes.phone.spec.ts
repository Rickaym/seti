import type { Page } from '@playwright/test'
import { diffCard, seedDiffAgent } from './support/calm-diff.js'
import { agentPanel, expectTab, panelTab } from './support/calm-panel.js'
import { addControl, noteOn, openFile, ownMessages, reviewBar, writeNote } from './support/diff-notes.js'
import { expect, test, toasts } from './support/fixtures.js'
import { tapMoreAction } from './support/phone-agent.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const ORDERS = 'src/routes/orders.ts'
const TEST = 'test/orders.test.ts'

async function openDiff(page: Page, id: string): Promise<void> {
  await page.goto(`/#agents/${id}`)
  await tapMoreAction(page, 'Files')
  await panelTab(page, 'Diff').tap()
  await expectTab(page, 'Diff')
}

/** Taps a line of the file's diff, whose whole row is its add control on a phone. */
async function tapLine(page: Page, file: string, line: string): Promise<void> {
  await addControl(page, file, line).tap()
}

test('a tap on a line takes a note, and two files of notes go to the agent as one message', async ({ page }) => {
  const { id } = await seedDiffAgent()
  await openDiff(page, id)
  await openFile(page, ORDERS, true)
  const line = addControl(page, ORDERS, 'line 7')
  const text = diffCard(page, ORDERS).getByText('const query = pageQuery.parse(c.req.query())', { exact: true })
  const [row, words] = [await line.boundingBox(), await text.boundingBox()]
  expect(row !== null && words !== null && row.x <= words.x && row.x + row.width >= words.x + words.width).toBe(true)
  await line.tap()
  const editor = noteOn(page, ORDERS, 'line 7')
  await expect(editor.getByRole('textbox')).toBeFocused()
  const lineBox = await line.boundingBox()
  const editorBox = await editor.boundingBox()
  expect(lineBox !== null && editorBox !== null && lineBox.y + lineBox.height <= editorBox.y).toBe(true)
  await expectTouchTarget(editor.getByRole('button', { name: 'One line more' }), 'one line more', 'both')
  await expectTouchTarget(editor.getByRole('button', { name: 'Save' }), 'Save')
  await expectTouchTarget(editor.getByRole('button', { name: 'Cancel' }), 'Cancel')
  await editor.getByRole('button', { name: 'One line more' }).tap()
  await writeNote(page, { file: ORDERS, lines: 'lines 7-8', text: 'Validate the page size too.' }, true)
  const saved = noteOn(page, ORDERS, 'lines 7-8')
  await expectTouchTarget(saved.getByRole('button', { name: 'Edit note on lines 7-8' }), 'Edit', 'both')
  await expectTouchTarget(saved.getByRole('button', { name: 'Remove note on lines 7-8' }), 'Remove', 'both')

  await openFile(page, TEST, true)
  await tapLine(page, TEST, 'line 2')
  await writeNote(page, { file: TEST, lines: 'line 2', text: 'Add a case for an empty page.' }, true)
  await expectTouchTarget(reviewBar(page).getByRole('button', { name: 'Send' }), 'Send')
  await expectTouchTarget(reviewBar(page).getByRole('button', { name: 'Discard' }), 'Discard')
  await expectFitsPhone(page, 'the Diff tab with notes')

  await page.reload()
  await openDiff(page, id)
  await expect(panelTab(page, 'Diff')).toHaveAccessibleName('Diff, 4 changed files, 2 notes')
  await expect(reviewBar(page).getByRole('status')).toHaveText('2 notes')
  await reviewBar(page).getByRole('button', { name: 'Send' }).tap()
  await expect(reviewBar(page)).toHaveCount(0)
  await agentPanel(page).getByRole('button', { name: 'Back to the chat' }).tap()

  const sent = ownMessages(page, 'Notes on your changes')
  await expect(sent).toHaveCount(1)
  await expect
    .poll(async () => sent.innerText())
    .toContain(
      [
        ': 2 notes on 2 files.',
        '',
        ORDERS,
        '- Lines 7-8',
        '  > const query = pageQuery.parse(c.req.query())',
        '  Validate the page size too.',
        '',
        TEST,
        '- Line 2',
        "  > describe('GET /orders')",
        '  Add a case for an empty page.',
      ].join('\n'),
    )
})

test('Discard on a phone asks first, then empties the draft', async ({ page }) => {
  const { id } = await seedDiffAgent()
  await openDiff(page, id)
  await openFile(page, TEST, true)
  await tapLine(page, TEST, 'line 2')
  await writeNote(page, { file: TEST, lines: 'line 2', text: 'Name the case.' }, true)
  await reviewBar(page).getByRole('button', { name: 'Discard' }).tap()
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'))
  await dialog.getByRole('button', { name: 'Discard' }).tap()
  await expect(reviewBar(page)).toHaveCount(0)
  await expect(panelTab(page, 'Diff')).toHaveAccessibleName('Diff, 4 changed files')
})

test.describe('when the send fails', () => {
  test.use({ failureToasts: true, allowedHttpStatuses: [409] })

  test('a phone keeps the draft and the failure', async ({ page }) => {
    const { id } = await seedDiffAgent()
    await page.route(`**/api/tasks/${id}/messages`, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 409, json: { error: { detail: 'The agent cannot take messages now' } } })
    })
    await openDiff(page, id)
    await openFile(page, TEST, true)
    await tapLine(page, TEST, 'line 2')
    await writeNote(page, { file: TEST, lines: 'line 2', text: 'Name the case.' }, true)
    await reviewBar(page).getByRole('button', { name: 'Send' }).tap()
    await expect(toasts(page).filter({ hasText: 'Your notes were not sent' })).toBeVisible()
    await expect(reviewBar(page).getByRole('status')).toHaveText('1 note')
    await expect(noteOn(page, TEST, 'line 2')).toContainText('Name the case.')
  })
})
