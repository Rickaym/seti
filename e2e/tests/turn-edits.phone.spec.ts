import { changedFile, diffCard } from './support/calm-diff.js'
import { agentPanel, expectTab } from './support/calm-panel.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { editedFile, editsLine, editsToggle, expectOneLine, seedTurnEdits } from './support/turn-edits.js'

test("a turn's one end line opens its files, and a file opens the Diff sheet on it", async ({ page }) => {
  const { id } = await seedTurnEdits()
  await page.goto(`/#agents/${id}`)
  const toggle = editsToggle(page)
  await expect(toggle).toContainText('Edited 2 files+4 -2 \u00b7 4 steps')
  await expect(toggle).not.toContainText('Turn done')
  await expect(toggle.getByText('$0.29')).toBeHidden()
  await expectOneLine(page)
  await expectTouchTarget(toggle, 'the edit line')
  await expectTouchTarget(editsLine(page).getByRole('button', { name: 'Copy reply' }), 'its Copy reply')
  await expectTouchTarget(editsLine(page).getByRole('button', { name: 'Diff', exact: true }), 'its Diff button')
  await toggle.tap()

  const file = editedFile(page, 'src/routes/orders.ts')
  await expectTouchTarget(file, 'an edited file')
  await expectFitsPhone(page, 'the opened edit line')
  await file.tap()
  await expectTab(page, 'Diff')
  await expect(changedFile(page, 'src/routes/orders.ts')).toHaveAttribute('aria-current', 'true')
  await expect(diffCard(page, 'src/routes/orders.ts')).toContainText('const query = pageQuery.parse(c.req.query())')

  await agentPanel(page).getByRole('button', { name: 'Back to the chat' }).tap()
  await expect(agentPanel(page)).toHaveCount(0)
  await expect(editsLine(page)).toBeVisible()
})

test('a failed turn that edited files keeps its outcome on one line on a phone', async ({ page }) => {
  const { id } = await seedTurnEdits(true)
  await page.goto(`/#agents/${id}`)
  const toggle = editsToggle(page)
  await expect(toggle).toContainText('Edited 2 files+4 -2 \u00b7 Turn failed: hit the step limit')
  await expect(toggle.getByText('$1.23')).toBeHidden()
  await expectOneLine(page, 'Turn failed')
  await expectFitsPhone(page, 'the failed edit line')
})
