import { changedFile, diffCard } from './support/calm-diff.js'
import { agentPanel, expectTab } from './support/calm-panel.js'
import { expect, test } from './support/fixtures.js'
import { editedFile, editsLine, seedTurnEdits, TURN_EDITS } from './support/turn-edits.js'

test('with the Calm layout off the line lists the edited files without a Diff button', async ({ page }) => {
  const { id } = await seedTurnEdits()
  await page.goto(`/#agents/${id}`)
  await expect(editsLine(page)).toHaveCount(1)
  await expect(editsLine(page)).toContainText('Edited 2 files+4 -2')
  await expect(editsLine(page).getByRole('button', { name: 'Diff', exact: true })).toHaveCount(0)
  await editsLine(page).getByRole('button', { expanded: false }).click()
  await expect(editsLine(page).getByRole('listitem')).toHaveText([
    /^Msrc\/routes\/orders\.ts\+2 -2$/u,
    /^Atest\/orders\.test\.ts\+2$/u,
  ])
  await expect(editedFile(page, 'src/routes/orders.ts')).toHaveCount(0)
})

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('a turn that edited files ends with what it changed, and a file opens the Diff tab on it', async ({ page }) => {
    const { id } = await seedTurnEdits()
    await page.goto(`/#agents/${id}`)
    const transcript = page.getByRole('main').getByRole('region', { name: 'Transcript' })
    await expect(transcript.getByText(TURN_EDITS.answer)).toBeVisible()
    await expect(editsLine(page)).toHaveCount(1)
    await expect(editsLine(page)).toContainText('Edited 2 files+4 -2')

    const toggle = editsLine(page).getByRole('button', { expanded: false })
    await toggle.click()
    await expect(editsLine(page).getByRole('button', { expanded: true })).toBeVisible()
    await expect(editsLine(page).getByRole('listitem')).toHaveText([
      /^Msrc\/routes\/orders\.ts\+2 -2$/u,
      /^Atest\/orders\.test\.ts\+2$/u,
    ])

    await editedFile(page, 'test/orders.test.ts').click()
    await expectTab(page, 'Diff')
    await expect(changedFile(page, 'test/orders.test.ts')).toHaveAttribute('aria-current', 'true')
    await expect(diffCard(page, 'test/orders.test.ts')).toContainText('New file')

    await editedFile(page, 'src/routes/orders.ts').click()
    await expect(changedFile(page, 'src/routes/orders.ts')).toHaveAttribute('aria-current', 'true')
    await expect(diffCard(page, 'src/routes/orders.ts')).toContainText('const query = pageQuery.parse(c.req.query())')

    await agentPanel(page).getByRole('button', { name: 'Close panel' }).click()
    await expect(agentPanel(page)).toHaveCount(0)
    await editsLine(page).getByRole('button', { name: 'Diff', exact: true }).click()
    await expectTab(page, 'Diff')
    await expect(changedFile(page, 'dump.log')).toHaveAttribute('aria-current', 'true')
  })
})
