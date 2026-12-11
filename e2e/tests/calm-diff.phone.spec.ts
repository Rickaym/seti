import { changedFile, changedFiles, diffCard, seedDiffAgent } from './support/calm-diff.js'
import { agentPanel, expectTab, panelTab } from './support/calm-panel.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('with the Calm layout off a phone agent has no panel tabs', async ({ page }) => {
  const { id } = await seedDiffAgent()
  await page.goto(`/#agents/${id}`)
  await expect(page.getByRole('main').getByRole('button', { name: 'Panel' })).toHaveCount(0)
  await expect(page.getByRole('tablist', { name: 'Panel tabs' })).toHaveCount(0)
})

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('Diff covers the screen with the changed files and the picked diff, and Back returns', async ({ page }) => {
    const { id, title } = await seedDiffAgent()
    await page.goto(`/#agents/${id}`)
    await page.getByRole('main').getByRole('button', { name: 'Panel' }).tap()
    await panelTab(page, 'Diff').tap()
    await expectTab(page, 'Diff')
    const panel = agentPanel(page)
    await expect(panel.getByText(title)).toBeVisible()
    await expect(panel.getByText('Diff', { exact: true }).first()).toBeVisible()

    const row = changedFile(page, 'src/routes/orders.ts')
    await expectTouchTarget(row, 'a changed file')
    await row.tap()
    await expect(row).toHaveAttribute('aria-current', 'true')
    await expect(diffCard(page, 'src/routes/orders.ts')).toContainText('const query = pageQuery.parse(c.req.query())')
    await expect(changedFiles(page).getByRole('button')).toHaveCount(4)
    await expectTouchTarget(panel.getByRole('combobox', { name: 'Compare against' }), 'the base picker')
    await expectFitsPhone(page, 'the Diff tab')

    await panel.getByRole('button', { name: 'Back to the chat' }).tap()
    await expect(agentPanel(page)).toHaveCount(0)
  })
})
