import type { Locator } from '@playwright/test'
import { changedFile, diffCard } from './support/calm-diff.js'
import { agentPanel, expectTab } from './support/calm-panel.js'
import { expect, test } from './support/fixtures.js'
import { editedFile, editsLine, editsToggle, expectOneLine, seedTurnEdits, TURN_EDITS } from './support/turn-edits.js'

const DOT = ' \u00b7 '

test('a turn that edited files ends in one line with its facts, and a file opens the Diff tab on it', async ({
  page,
}) => {
  const { id } = await seedTurnEdits()
  await page.goto(`/#agents/${id}`)
  const transcript = page.getByRole('main').getByRole('region', { name: 'Transcript' })
  await expect(transcript.getByText(TURN_EDITS.answer)).toBeVisible()
  await expect(editsLine(page)).toHaveCount(1)
  const toggle = editsToggle(page)
  await expect(toggle).toHaveText(`Edited 2 files+4 -2${DOT}4 steps${DOT}1m 04s${DOT}$0.29`)
  await expectOneLine(page)
  await expect(editsLine(page).getByRole('button', { name: 'Copy reply' })).toBeVisible()
  await expect(transcript.getByText(/^Turn done/)).toHaveText([`Turn done${DOT}4 steps${DOT}1m 04s${DOT}$0.29`])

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

test('a failed turn that edited files keeps its outcome in words on its one line', async ({ page }) => {
  const { id } = await seedTurnEdits(true)
  await page.goto(`/#agents/${id}`)
  const transcript = page.getByRole('main').getByRole('region', { name: 'Transcript' })
  await expect(transcript.getByText(TURN_EDITS.answer)).toBeVisible()
  const toggle = editsToggle(page)
  await expect(toggle).toHaveText(
    `Edited 2 files+4 -2${DOT}Turn failed: hit the step limit${DOT}31 steps${DOT}4m 12s${DOT}$1.23`,
  )
  await expectOneLine(page, 'Turn failed')
  const outcome = toggle.getByText('Turn failed', { exact: true })
  const label = toggle.getByText('Edited 2 files', { exact: true })
  const colour = async (part: Locator) => part.evaluate((el) => getComputedStyle(el).color)
  expect(await colour(outcome), 'the outcome keeps the failure colour').not.toBe(await colour(label))
  await expect(transcript.getByText(/^Turn done/)).toHaveCount(1)
})
