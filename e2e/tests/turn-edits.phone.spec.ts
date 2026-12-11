import { changedFile, diffCard } from './support/calm-diff.js'
import { agentPanel, expectTab } from './support/calm-panel.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { editedFile, editsLine, seedTurnEdits } from './support/turn-edits.js'

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test("a turn's edit line opens its files, and a file opens the Diff sheet on it", async ({ page }) => {
    const { id } = await seedTurnEdits()
    await page.goto(`/#agents/${id}`)
    await expect(editsLine(page)).toContainText('Edited 2 files+4 -2')
    const toggle = editsLine(page).getByRole('button', { expanded: false })
    await expectTouchTarget(toggle, 'the edit line')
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
})
