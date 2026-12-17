import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'
import { expectTouchTarget } from './phone-layout.js'
import { openHomeTerminal, run, screenOf, terminalIn } from './terminal.js'

/** Clears the aliases and folders, so each test starts with nothing set up. */
export async function clearAgentTerminalSetup(request: APIRequestContext): Promise<void> {
  expect((await request.put('/api/agent-terminal/aliases', { data: { text: '' } })).ok()).toBe(true)
  expect((await request.put('/api/agent-terminal/folders', { data: { paths: [] } })).ok()).toBe(true)
}

async function openSetup(page: Page): Promise<Locator> {
  await page.goto('/#settings')
  await openHomeTerminal(page, { fresh: true })
  const terminal = terminalIn(page)
  await run(terminal, 'echo ready-$((1+1))')
  await expect(screenOf(terminal)).toContainText('ready-2')
  await terminal.getByRole('button', { name: 'More terminal actions' }).click()
  await page.getByRole('menuitem', { name: 'Setup', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Agent terminals' })
  await expect(dialog).toBeVisible()
  return dialog
}

/**
 * The aliases save from the terminal's menu, warn about a line that looks like a token without
 * refusing it, and the folder list adds, refuses and removes; a phone's controls take a tap.
 */
export async function agentTerminalSetupWorks(page: Page, phone = false): Promise<void> {
  const dialog = await openSetup(page)
  const guide = dialog.getByRole('button', { name: 'Where things go' })
  if (phone) {
    await expectTouchTarget(guide, 'Where things go')
  }
  await guide.click()
  await expect(dialog.getByText('Install and update plugins in the home terminal.', { exact: false })).toBeVisible()
  await guide.click()
  const aliases = dialog.getByLabel('Aliases', { exact: true })
  await expect(aliases).toHaveValue('')
  const save = dialog.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeDisabled()
  await aliases.fill("alias gs='git status'")
  await save.click()
  await expect(page.getByText('Aliases saved')).toBeVisible()
  await expect(save).toBeDisabled()

  await aliases.fill(`alias gs='git status'\nexport GITHUB_TOKEN=ghp_${'a1B2c3D4'.repeat(5)}`)
  await save.click()
  await expect(dialog.getByRole('status').filter({ hasText: 'Line 2 looks like a credential' })).toBeVisible()

  const folder = dialog.getByLabel('Folders', { exact: true })
  const add = dialog.getByRole('button', { name: 'Add', exact: true })
  await folder.fill('/')
  await add.click()
  await expect(dialog.getByRole('status').filter({ hasText: 'home folder' })).toBeVisible()
  await folder.fill('/usr/share/zoneinfo')
  await add.click()
  const list = dialog.getByRole('list', { name: "Folders agents' terminals show" })
  await expect(list.getByText('/usr/share/zoneinfo', { exact: true })).toBeVisible()
  await expect(folder).toHaveValue('')
  if (phone) {
    await expectTouchTarget(save, 'Save')
    await expectTouchTarget(add, 'Add')
  }
  await list.getByRole('button', { name: 'Remove /usr/share/zoneinfo' }).click()
  await expect(list).toBeHidden()

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  const reopened = await openSetup(page)
  await expect(reopened.getByLabel('Aliases', { exact: true })).toHaveValue(/GITHUB_TOKEN/)
  await page.keyboard.press('Escape')
}
