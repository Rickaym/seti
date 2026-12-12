import type { Page } from '@playwright/test'
import { changedFile, seedDiffAgent } from './support/calm-diff.js'
import { agentPanel, expectTab, panelTab } from './support/calm-panel.js'
import { addControl, noteOn, openFile, ownMessages, reviewBar, writeNote } from './support/diff-notes.js'
import { expect, test, toasts } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const ORDERS = 'src/routes/orders.ts'
const TEST = 'test/orders.test.ts'

async function openDiff(page: Page, id: string): Promise<void> {
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByTestId('agent-header').getByRole('button', { name: 'Diff', exact: true }).click()
  await expectTab(page, 'Diff')
}

/** A two-line note and a removed-line note on the orders route, and one on the new test. */
async function addThreeNotes(page: Page): Promise<void> {
  await openFile(page, ORDERS)
  const line7 = addControl(page, ORDERS, 'line 7')
  await line7.hover()
  await line7.click()
  await addControl(page, ORDERS, 'line 8').click({ modifiers: ['Shift'] })
  await writeNote(page, { file: ORDERS, lines: 'lines 7-8', text: 'Validate the page size too.' })

  await addControl(page, ORDERS, 'removed line 7').focus()
  await page.keyboard.press('Enter')
  await noteOn(page, ORDERS, 'removed line 7').getByRole('textbox').fill('Why did the offset go?')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(noteOn(page, ORDERS, 'removed line 7')).toContainText('Why did the offset go?')

  await openFile(page, TEST)
  await addControl(page, TEST, 'line 2').click()
  await writeNote(page, { file: TEST, lines: 'line 2', text: 'Add a case for an empty page.' })
}

test('notes on two files survive a reload and go to the agent as one message', async ({ page }) => {
  const { id } = await seedDiffAgent()
  await openDiff(page, id)
  await addThreeNotes(page)
  await expect(panelTab(page, 'Diff')).toHaveAccessibleName('Diff, 4 changed files, 3 notes')
  await expect(reviewBar(page).getByRole('status')).toHaveText('3 notes')

  await page.reload()
  await openDiff(page, id)
  await expect(panelTab(page, 'Diff')).toHaveAccessibleName('Diff, 4 changed files, 3 notes')
  await expect(changedFile(page, ORDERS)).toHaveAccessibleName(`${ORDERS}, modified, 2 notes`)
  await openFile(page, ORDERS)
  await expect(noteOn(page, ORDERS, 'lines 7-8')).toContainText('Validate the page size too.')

  await noteOn(page, ORDERS, 'removed line 7').getByRole('button', { name: 'Edit note on removed line 7' }).click()
  await noteOn(page, ORDERS, 'removed line 7').getByRole('textbox').fill('Why did the offset go? Keep it.')
  await noteOn(page, ORDERS, 'removed line 7').getByRole('button', { name: 'Save' }).click()
  await reviewBar(page).getByRole('textbox', { name: 'Overall comment' }).fill('Close; fix these first.')
  await reviewBar(page).getByRole('button', { name: 'Send' }).click()

  const sent = ownMessages(page, 'Notes on your changes')
  await expect(sent).toHaveCount(1)
  await expect
    .poll(async () => sent.innerText())
    .toContain(
      [
        ': 3 notes on 2 files.',
        '',
        'Close; fix these first.',
        '',
        ORDERS,
        '- Removed line 7',
        "  > const page = Number(c.req.query('page') ?? 1)",
        '  Why did the offset go? Keep it.',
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
  await expect(reviewBar(page)).toHaveCount(0)
  await expect(panelTab(page, 'Diff')).toHaveAccessibleName('Diff, 4 changed files')
  await page.reload()
  await openDiff(page, id)
  await expect(reviewBar(page)).toHaveCount(0)
})

test('Discard asks first, then empties the draft', async ({ page }) => {
  const { id } = await seedDiffAgent()
  await openDiff(page, id)
  await openFile(page, TEST)
  await addControl(page, TEST, 'line 1').click()
  await noteOn(page, TEST, 'line 1').getByRole('button', { name: 'Cancel' }).click()
  await expect(reviewBar(page)).toHaveCount(0)
  await addControl(page, TEST, 'line 1').click()
  await writeNote(page, { file: TEST, lines: 'line 1', text: 'Import it from the helper.' })

  await reviewBar(page).getByRole('button', { name: 'Discard' }).click()
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'))
  await expect(dialog).toContainText('Discard 1 note?')
  await dialog.getByRole('button', { name: 'Discard' }).click()
  await expect(reviewBar(page)).toHaveCount(0)
  await expect(noteOn(page, TEST, 'line 1')).toHaveCount(0)
  await expect(panelTab(page, 'Diff')).toHaveAccessibleName('Diff, 4 changed files')
})

test.describe('when the send fails', () => {
  test.use({ failureToasts: true, allowedHttpStatuses: [409] })

  test('the draft stays whole and the failure stays until dismissed', async ({ page }) => {
    const { id } = await seedDiffAgent()
    await page.route(`**/api/tasks/${id}/messages`, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.fallback()
        return
      }
      await route.fulfill({ status: 409, json: { error: { detail: 'The agent cannot take messages now' } } })
    })
    await openDiff(page, id)
    await openFile(page, TEST)
    await addControl(page, TEST, 'line 2').click()
    await writeNote(page, { file: TEST, lines: 'line 2', text: 'Name the case.' })
    await reviewBar(page).getByRole('button', { name: 'Send' }).click()

    const notice = toasts(page).filter({ hasText: 'Your notes were not sent' })
    await expect(notice).toContainText('The agent cannot take messages now')
    await expect(reviewBar(page).getByRole('status')).toHaveText('1 note')
    await expect(noteOn(page, TEST, 'line 2')).toContainText('Name the case.')
    await expect(ownMessages(page, 'Notes on your changes')).toHaveCount(0)
    await expect(page.locator('[data-pending-send]')).toHaveCount(0)
    await expect(agentPanel(page)).toBeVisible()
  })
})
