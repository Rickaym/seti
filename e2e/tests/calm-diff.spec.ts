import type { Page } from '@playwright/test'
import { changedFile, changedFiles, diffCard, seedDiffAgent } from './support/calm-diff.js'
import { agentPanel, expectTab, panelTab } from './support/calm-panel.js'
import { seedTreeAgent } from './support/files-tree.js'
import { expect, test } from './support/fixtures.js'
import { pickOption } from './support/select.js'

const header = (page: Page) => page.getByRole('main').getByTestId('agent-header')

test('Diff sits between Files and Terminal and shows what the agent changed', async ({ page }) => {
  const { id } = await seedDiffAgent()
  await page.goto(`/#agents/${id}`)
  const tools = header(page).getByRole('button', { name: /^(Files|Diff|Terminal)$/u })
  await expect(tools).toHaveCount(3)
  expect(await tools.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))).toEqual([
    'Files',
    'Diff',
    'Terminal',
  ])
  const diff = header(page).getByRole('button', { name: 'Diff', exact: true })
  await diff.click()
  await expect(diff).toHaveCount(0)
  await expectTab(page, 'Diff')
  await expect(panelTab(page, 'Diff')).toHaveAccessibleName('Diff, 4 changed files')

  const panel = agentPanel(page)
  await expect(panel.getByRole('combobox', { name: 'Compare against' })).toHaveText('origin/main')
  await expect(panel.getByText('4 files', { exact: true })).toBeVisible()
  await expect(changedFiles(page).getByRole('button')).toHaveText([
    /^Adump\.log\+4000$/u,
    /^Dsrc\/legacy\.ts-1$/u,
    /^Msrc\/routes\/orders\.ts\+2 -2$/u,
    /^Atest\/orders\.test\.ts\+2$/u,
  ])
  await expect(changedFile(page, 'dump.log')).toHaveAttribute('aria-current', 'true')
  await expect(diffCard(page, 'dump.log')).toContainText('Too large to show here')

  await changedFile(page, 'src/routes/orders.ts').click()
  const card = diffCard(page, 'src/routes/orders.ts')
  await expect(card).toContainText('@@ -4,7 +4,7 @@')
  await expect(card).toContainText("const page = Number(c.req.query('page') ?? 1)")
  await expect(card).toContainText('const query = pageQuery.parse(c.req.query())')

  await changedFile(page, 'test/orders.test.ts').click()
  await expect(diffCard(page, 'test/orders.test.ts')).toContainText('New file')
  await changedFile(page, 'src/legacy.ts').click()
  await expect(diffCard(page, 'src/legacy.ts')).toContainText('Deleted file')

  await pickOption(panel.getByRole('combobox', { name: 'Compare against' }), 'feat/cursor')
  await expect(changedFiles(page).getByRole('button')).toHaveCount(3)
  await expect(changedFile(page, 'src/routes/orders.ts')).toHaveCount(0)
  await pickOption(panel.getByRole('combobox', { name: 'Repository' }), 'web')
  await expect(panel.getByRole('status')).toHaveText('No changes against origin/main.')

  await panelTab(page, 'Diff').focus()
  await page.keyboard.press('Escape')
  await expect(agentPanel(page)).toHaveCount(0)
  await expect(diff).toBeVisible()
  await expect(diff).not.toHaveAttribute('aria-pressed', 'true')
})

test('a long change list stays one scrolling list, and its last file opens', async ({ page }) => {
  const { id } = await seedDiffAgent({ extra: 150 })
  await page.goto(`/#agents/${id}`)
  await header(page).getByRole('button', { name: 'Diff', exact: true }).click()
  await expect(panelTab(page, 'Diff')).toHaveAccessibleName('Diff, 154 changed files')
  const rows = changedFiles(page).getByRole('listitem')
  await expect(rows.first()).toHaveAttribute('aria-setsize', '154')
  expect(await rows.count()).toBeLessThan(154)
  await changedFiles(page).getByRole('button').first().focus()
  await page.keyboard.press('End')
  await expect(changedFile(page, 'test/orders.test.ts')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(diffCard(page, 'test/orders.test.ts')).toContainText("describe('GET /orders')")
})

test('an agent without a repository says there is nothing to compare', async ({ page }) => {
  const { id } = await seedTreeAgent()
  await page.goto(`/#agents/${id}`)
  await header(page).getByRole('button', { name: 'Diff', exact: true }).click()
  await expectTab(page, 'Diff')
  await expect(agentPanel(page).getByRole('status')).toHaveText(
    'The agent works in no repository yet, so there is nothing to compare.',
  )
})

test('Files and Diff follow the same change in a nested clone', async ({ page }) => {
  const { id } = await seedDiffAgent()
  await page.goto(`/#agents/${id}`)
  await header(page).getByRole('button', { name: 'Files', exact: true }).click()
  const panel = agentPanel(page)
  await panel.getByRole('button', { name: /^Changed 4/u }).click()
  await panel.getByRole('button', { name: 'View diff of src/routes/orders.ts' }).click()
  const card = diffCard(page, 'src/routes/orders.ts')
  await card.getByRole('button', { name: 'Open in Files' }).click()
  await expectTab(page, 'Files')
  await expect(panel.getByText('orders.ts', { exact: true }).first()).toBeVisible()
  await panel.getByRole('button', { name: 'View diff', exact: true }).click()
  await expect(card).toBeVisible()
  await panel.getByRole('button', { name: 'Show more diffs' }).click()
  await expect(diffCard(page, 'src/legacy.ts')).toContainText('Deleted file')
  await changedFile(page, 'src/legacy.ts').click()
  await expect(diffCard(page, 'src/legacy.ts').getByRole('button', { name: 'Open in Files' })).toHaveCount(0)
})
