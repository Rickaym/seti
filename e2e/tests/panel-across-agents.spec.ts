import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { agentHeader } from './support/calm-header.js'
import { agentPanel, expectTab, panelTab, terminalTabs } from './support/calm-panel.js'
import { newShell } from './support/drawer-terminal.js'
import { paths } from './support/env.js'
import { seedTreeAgent, treeRow } from './support/files-tree.js'
import { expect, test } from './support/fixtures.js'
import { markTerminal, terminalMark, terminalSockets } from './support/kept-terminal.js'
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
  const sockets = terminalSockets(page)
  await agentHeader(page).getByRole('button', { name: 'Terminal', exact: true }).click()
  await expectTab(page, 'Terminal')
  const panel = agentPanel(page)
  await newShell(page, panel, 'This agent')
  await run(panel, 'echo "at:$(pwd):"')
  await expect(screenOf(panel)).toContainText(`${first.label}:`)
  await markTerminal(panel, 'first')

  await page.goto(`/#agents/${second.id}`)
  await expectTab(page, 'Terminal')
  await expect(terminalTabs(page)).toHaveCount(0)
  await expect(panel.getByText('No terminal is open.')).toBeVisible()
  expect(await runningTerminals(request), 'no shell starts on its own').toHaveLength(1)
  await newShell(page, panel, 'This agent')
  await run(panel, 'echo "at:$(pwd):"')
  await expect(screenOf(panel)).toContainText(`${second.label}:`)
  await expect(screenOf(panel)).not.toContainText(first.label)

  await page.goto(`/#agents/${first.id}`)
  await expectTab(page, 'Terminal')
  await expect(terminalTabs(page)).toHaveCount(1)
  await expect(screenOf(panel)).toContainText(`${first.label}:`)
  expect(await terminalMark(panel), "the first agent's terminal view is the same one").toBe('first')
  expect(sockets, 'each shell connected once').toHaveLength(2)
  expect(await runningTerminals(request)).toHaveLength(2)

  await panel.getByRole('button', { name: 'Close panel' }).click()
  await expect(agentPanel(page)).toHaveCount(0)
  await page.goto(`/#agents/${second.id}`)
  await expect(agentHeader(page).getByRole('button', { name: 'Terminal', exact: true })).toBeVisible()
  await expect(agentPanel(page)).toHaveCount(0)
  await stopAllTerminals(request)
})

test("an agent's terminal shows the output its shell sent while another agent was open", async ({ page, request }) => {
  await stopAllTerminals(request)
  const first = await seedTreeAgent()
  const second = await seedTreeAgent()
  await page.goto(`/#agents/${first.id}`)
  await agentHeader(page).getByRole('button', { name: 'Terminal', exact: true }).click()
  const panel = agentPanel(page)
  await newShell(page, panel, 'This agent')
  await run(panel, 'sleep 1; seq 1 300 | sed "s/^/while-away-/"; echo done-$((40+2)); touch away-done')
  await markTerminal(panel, 'first')
  const sockets = terminalSockets(page)

  await page.goto(`/#agents/${second.id}`)
  await expect(panel.getByText('No terminal is open.')).toBeVisible()
  await expect.poll(() => fs.existsSync(path.join(paths.root, first.label, 'away-done'))).toBe(true)

  await page.goto(`/#agents/${first.id}`)
  await expect(screenOf(panel)).toContainText('done-42')
  await expect(screenOf(panel)).toContainText('while-away-300')
  expect(await terminalMark(panel), 'the same view').toBe('first')
  expect(sockets, 'no reconnect').toHaveLength(0)
  await panel.getByRole('button', { name: 'Find in terminal output' }).click()
  await panel.getByRole('searchbox', { name: 'Find in terminal' }).fill('while-away-150')
  await expect(panel.getByRole('search').getByRole('status'), 'find reads the held output').toHaveText('1 of 1')
  await page.keyboard.press('Escape')

  await panel.getByRole('button', { name: 'Restart terminal' }).click()
  await run(panel, 'echo fresh-$((1+1))')
  await expect(screenOf(panel)).toContainText('fresh-2')
  await expect(screenOf(panel), 'the new shell starts clean').not.toContainText('while-away')
  await stopAllTerminals(request)
})

test('the home terminal stays put across agents: same view, same text, same focus, no reconnect', async ({
  page,
  request,
}) => {
  await stopAllTerminals(request)
  const first = await seedTreeAgent()
  const second = await seedTreeAgent()
  await page.goto(`/#agents/${first.id}`)
  await agentHeader(page).getByRole('button', { name: 'Terminal', exact: true }).click()
  const panel = agentPanel(page)
  await expect(terminalTabs(page)).toHaveCount(0)
  await newShell(page, panel, 'Home')
  await expect(terminalTabs(page).first()).toHaveAttribute('aria-selected', 'true')
  await run(panel, 'echo home-$((6*7))')
  await expect(screenOf(panel)).toContainText('home-42')
  await markTerminal(panel, 'home')
  const sockets = terminalSockets(page)

  await page.goto(`/#agents/${second.id}`)
  await expectTab(page, 'Terminal')
  await expect(terminalTabs(page)).toHaveText(['Home'])
  expect(await terminalMark(panel), 'the home terminal view is the same one').toBe('home')
  await expect(screenOf(panel)).toContainText('home-42')
  const focused = async () => page.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea'))
  await expect.poll(focused, 'focus stays in the home terminal').toBe(true)
  await page.keyboard.type('echo still-$((2+3))')
  await page.keyboard.press('Enter')
  await expect(screenOf(panel)).toContainText('still-5')
  expect(sockets, 'the home terminal did not reconnect').toHaveLength(0)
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
