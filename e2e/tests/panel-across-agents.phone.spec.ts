import type { Page } from '@playwright/test'
import { agentPanel, expectTab, panelTab, terminalTabs } from './support/calm-panel.js'
import { newShell } from './support/drawer-terminal.js'
import { seedTreeAgent, treeRow } from './support/files-tree.js'
import { expect, test } from './support/fixtures.js'
import { markTerminal, terminalMark, terminalSockets } from './support/kept-terminal.js'
import { expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { pickOption } from './support/select.js'
import { run, screenOf, stopAllTerminals } from './support/terminal.js'
import { filesPanel } from './support/viewer-files.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

/** Opens the agent's panel sheet on Files from More. */
async function openFiles(page: Page): Promise<void> {
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button', { name: 'Files' }).tap()
  await expectTab(page, 'Files')
}

test("on a phone another agent opens on its chat, and each agent's Terminal keeps its own shell", async ({
  page,
  request,
}) => {
  await stopAllTerminals(request)
  const first = await seedTreeAgent()
  const second = await seedTreeAgent()
  await page.goto(`/#agents/${first.id}`)
  const sockets = terminalSockets(page)
  await openFiles(page)
  await panelTab(page, 'Terminal').tap()
  const panel = agentPanel(page)
  await newShell(page, panel, 'This agent')
  await run(panel, 'echo "at:$(pwd):"')
  await expect(screenOf(panel)).toContainText(`${first.label}:`)
  await markTerminal(panel, 'first')

  await page.goto(`/#agents/${second.id}`)
  await expect(agentPanel(page)).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Reply' })).toBeVisible()
  await openFiles(page)
  await pickOption(filesPanel(page).getByRole('combobox', { name: 'Root' }), 'Tree')
  const tree = filesPanel(page).getByRole('list', { name: 'Folder tree' })
  await expect(tree.getByRole('button', { name: treeRow(second.label) })).toBeVisible()
  await expect(tree.getByRole('button', { name: treeRow(first.label) })).toHaveCount(0)
  await expectTouchTarget(panelTab(page, 'Terminal'))
  await panelTab(page, 'Terminal').tap()
  await newShell(page, panel, 'This agent')
  await run(panel, 'echo "at:$(pwd):"')
  await expect(screenOf(panel)).toContainText(`${second.label}:`)
  await expect(screenOf(panel)).not.toContainText(first.label)
  await panel.getByRole('button', { name: 'Back to the chat' }).tap()

  await page.goto(`/#agents/${first.id}`)
  await expect(agentPanel(page)).toHaveCount(0)
  await openFiles(page)
  await panelTab(page, 'Terminal').tap()
  await expect(terminalTabs(page)).toHaveCount(1)
  await expect(screenOf(panel)).toContainText(`${first.label}:`)
  expect(await terminalMark(panel), "the first agent's terminal view is the same one").toBe('first')
  expect(sockets, 'each shell connected once').toHaveLength(2)
})
