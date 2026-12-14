import type { Page } from '@playwright/test'
import { agentPanel, expectBeside, expectTab, panelTab, terminalTabs } from './support/calm-panel.js'
import { newShell } from './support/drawer-terminal.js'
import { seedTreeAgent, treeRow } from './support/files-tree.js'
import { expect, test, unique } from './support/fixtures.js'
import { startAgent } from './support/grid.js'
import { FAKE_CLAUDE_ENV, startShellAgent } from './support/processes.js'
import { pickOption } from './support/select.js'
import { seedSession, sideChat } from './support/side-chat.js'
import { run, screenOf, startIdleAgent, stopAllTerminals } from './support/terminal.js'
import { filesPanel } from './support/viewer-files.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const header = (page: Page) => page.getByRole('main')
const transcript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })
const groupChat = (page: Page) => page.getByRole('complementary', { name: 'Group chat' })

test('Files opens in the right panel beside the chat, resizes and closes with Esc', async ({ page }) => {
  const { id, label } = await seedTreeAgent()
  await page.goto(`/#agents/${id}`)
  const files = header(page).getByRole('button', { name: 'Files', exact: true })
  await files.click()
  await expect(files).toHaveCount(0)
  await expectTab(page, 'Files')
  await expectBeside(page, transcript(page))
  await expect(page.getByRole('separator', { name: 'Resize panel' })).toBeVisible()

  const panel = filesPanel(page)
  await pickOption(panel.getByRole('combobox', { name: 'Root' }), 'Tree')
  const tree = panel.getByRole('list', { name: 'Folder tree' })
  await tree.getByRole('button', { name: treeRow(label) }).click()
  await tree.getByRole('button', { name: treeRow('src') }).click()
  await tree.getByRole('button', { name: treeRow('main.ts') }).click()
  await expect(panel.getByRole('region', { name: 'File src/main.ts' })).toBeVisible()
  await expect(panel.getByText('export const treeGrown = true')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Edit' })).toBeVisible()

  await panelTab(page, 'Processes').click()
  await expectTab(page, 'Processes')
  await expect(filesPanel(page)).toBeHidden()
  await panelTab(page, 'Files').click()
  await expect(panel.getByRole('region', { name: 'File src/main.ts' })).toBeVisible()

  await panelTab(page, 'Files').focus()
  await page.keyboard.press('Escape')
  await expect(agentPanel(page)).toHaveCount(0)
  await expect(files).toBeVisible()
})

test("Terminal holds the agent's terminals as sub-tabs, each a working shell, and starts none itself", async ({
  page,
  request,
}) => {
  await stopAllTerminals(request)
  const title = unique('Panel terminal')
  const id = await startIdleAgent(request, title)
  await page.goto(`/#agents/${id}`)
  await header(page).getByRole('button', { name: 'Terminal', exact: true }).click()
  await expectTab(page, 'Terminal')
  await expect(page).toHaveURL(new RegExp(`#agents/${id}$`, 'u'))
  const shell = agentPanel(page)
  await expect(terminalTabs(page)).toHaveCount(0)
  await newShell(page, shell, 'This agent')
  await expect(terminalTabs(page).first()).toHaveText(title)
  await run(shell, 'echo seti-in-panel')
  await expect(screenOf(shell)).toContainText(/echo seti-in-panel.*seti-in-panel/u)

  await newShell(page, shell, 'This agent')
  await expect(terminalTabs(page)).toHaveCount(2)
  await expect(terminalTabs(page).nth(1)).toHaveAttribute('aria-selected', 'true')
  await terminalTabs(page).first().click()
  await expect(screenOf(shell)).toContainText('seti-in-panel')
  await shell.getByRole('button', { name: 'Close terminal' }).click()
  await expect(terminalTabs(page)).toHaveCount(1)
  await shell.getByRole('button', { name: 'Close terminal' }).click()
  await expect(terminalTabs(page)).toHaveCount(0)
})

test('Processes, from More, lists what the agent runs, with Stop, in the same panel', async ({ page, request }) => {
  const id = await startShellAgent(request)
  await page.goto(`/#agents/${id}`)
  await header(page).getByRole('button', { name: 'More actions' }).click()
  const item = page.getByRole('menu').getByRole('menuitem', { name: /^Processes/ })
  await expect(item).toHaveAccessibleName('Processes, 1 running')
  await item.click()
  await expectTab(page, 'Processes')
  await expect(page.getByRole('dialog', { name: 'Processes' })).toHaveCount(0)
  const row = agentPanel(page).getByRole('region', { name: 'Background shells' }).getByTestId('shell-row')
  await expect(row).toContainText('Run the dev server')
  await row.getByRole('button', { name: 'Stop Run the dev server' }).click()
  await expect(row).toContainText('stopped')
})

test('the side chat and the group chat take the same slot, one at a time', async ({ page, request }) => {
  const id = await startAgent(request, unique('Panel side chat'))
  await seedSession(id)
  await page.goto(`/#agents/${id}`)
  await header(page).getByRole('button', { name: 'Files', exact: true }).click()
  await expectTab(page, 'Files')

  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill('>Ask aside')
  await palette.getByRole('option', { name: /Ask aside/ }).click()
  const dock = agentPanel(page).and(page.locator('[data-agent-panel="dock"]'))
  await expect(dock).toBeVisible()
  await expect(sideChat(page)).toBeVisible()
  await expect(filesPanel(page)).toBeHidden()
  await expectBeside(page, transcript(page))

  await page.keyboard.press('Control+Shift+L')
  await expect(groupChat(page)).toBeVisible()
  await expect(agentPanel(page)).toHaveCount(0)
  const chatBox = await groupChat(page).boundingBox()
  const column = await transcript(page).boundingBox()
  expect((chatBox?.x ?? 0) + 1).toBeGreaterThan((column?.x ?? 0) + (column?.width ?? 0))

  await header(page).getByRole('button', { name: 'Files', exact: true }).click()
  await expect(groupChat(page)).toHaveCount(0)
  await expectTab(page, 'Files')
})

test("the open panel's tabs sit level with the agent header, which ends at the panel's edge", async ({ page }) => {
  const { id } = await seedTreeAgent()
  await page.goto(`/#agents/${id}`)
  const agentBar = page.getByTestId('agent-header')
  const wide = await agentBar.boundingBox()
  await header(page).getByRole('button', { name: 'Files', exact: true }).click()
  await expectTab(page, 'Files')
  const tabs = page.getByRole('tablist', { name: 'Panel tabs' }).locator('xpath=..')
  const [bar, strip, panel] = await Promise.all([
    agentBar.boundingBox(),
    tabs.boundingBox(),
    agentPanel(page).boundingBox(),
  ])
  if (wide === null || bar === null || strip === null || panel === null) {
    throw new Error('the header and the panel are not laid out')
  }
  expect(Math.abs(strip.y - bar.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(strip.height - bar.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(panel.y - bar.y)).toBeLessThanOrEqual(1)
  expect(bar.x + bar.width).toBeLessThanOrEqual(panel.x + 1)
  expect(bar.width).toBeLessThan(wide.width)
  await page.screenshot({ path: test.info().outputPath('panel-level-header.png') })
  for (const name of ['Agent settings', 'More actions']) {
    const button = await agentBar.getByRole('button', { name }).boundingBox()
    expect((button?.x ?? 0) + (button?.width ?? 0), name).toBeLessThanOrEqual(panel.x)
  }
})
