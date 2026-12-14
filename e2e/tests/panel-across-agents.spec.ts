import type { Page } from '@playwright/test'
import { agentHeader } from './support/calm-header.js'
import { agentPanel, expectTab, panelTab, terminalTabs } from './support/calm-panel.js'
import { seedTreeAgent, treeRow } from './support/files-tree.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { pickOption } from './support/select.js'
import { run, runningTerminals, screenOf, stopAllTerminals } from './support/terminal.js'
import { filesPanel } from './support/viewer-files.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const folderTree = async (page: Page) => {
  await pickOption(filesPanel(page).getByRole('combobox', { name: 'Root' }), 'Tree')
  return filesPanel(page).getByRole('list', { name: 'Folder tree' })
}

const panelWidth = async (page: Page) => (await agentPanel(page).boundingBox())?.width ?? 0

test('the panel stays on Terminal across agents, each showing its own shells', async ({ page, request }) => {
  await stopAllTerminals(request)
  const first = await seedTreeAgent()
  const second = await seedTreeAgent()
  await page.goto(`/#agents/${first.id}`)
  await agentHeader(page).getByRole('button', { name: 'Terminal', exact: true }).click()
  await expectTab(page, 'Terminal')
  const panel = agentPanel(page)
  await run(panel, 'echo "at:$(pwd):"')
  await expect(screenOf(panel)).toContainText(`${first.label}:`)

  await page.goto(`/#agents/${second.id}`)
  await expectTab(page, 'Terminal')
  await expect(terminalTabs(page)).toHaveCount(0)
  await expect(panel.getByText("No terminal is open in this agent's folder.")).toBeVisible()
  expect(await runningTerminals(request), 'no shell starts on its own').toHaveLength(1)
  await panel.getByRole('button', { name: 'New', exact: true }).click()
  await run(panel, 'echo "at:$(pwd):"')
  await expect(screenOf(panel)).toContainText(`${second.label}:`)
  await expect(screenOf(panel)).not.toContainText(first.label)

  await page.goto(`/#agents/${first.id}`)
  await expectTab(page, 'Terminal')
  await expect(terminalTabs(page)).toHaveCount(1)
  await expect(screenOf(panel)).toContainText(`${first.label}:`)
  expect(await runningTerminals(request)).toHaveLength(2)

  await panel.getByRole('button', { name: 'Close panel' }).click()
  await expect(agentPanel(page)).toHaveCount(0)
  await page.goto(`/#agents/${second.id}`)
  await expect(agentHeader(page).getByRole('button', { name: 'Terminal', exact: true })).toBeVisible()
  await expect(agentPanel(page)).toHaveCount(0)
  await stopAllTerminals(request)
})

test("the panel stays on Files and Processes across agents at its width, showing the new agent's", async ({ page }) => {
  const first = await seedTreeAgent()
  const second = await seedTreeAgent()
  await page.goto(`/#agents/${first.id}`)
  await agentHeader(page).getByRole('button', { name: 'Files', exact: true }).click()
  await expectTab(page, 'Files')
  await expect((await folderTree(page)).getByRole('button', { name: treeRow(first.label) })).toBeVisible()
  const width = await panelWidth(page)

  await page.goto(`/#agents/${second.id}`)
  await expectTab(page, 'Files')
  const tree = await folderTree(page)
  await expect(tree.getByRole('button', { name: treeRow(second.label) })).toBeVisible()
  await expect(tree.getByRole('button', { name: treeRow(first.label) })).toHaveCount(0)
  expect(await panelWidth(page)).toBe(width)

  await panelTab(page, 'Processes').click()
  await expectTab(page, 'Processes')
  await page.goto(`/#agents/${first.id}`)
  await expectTab(page, 'Processes')
  await expect(filesPanel(page)).toBeHidden()
})
