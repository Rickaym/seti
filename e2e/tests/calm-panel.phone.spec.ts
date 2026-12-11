import type { Page } from '@playwright/test'
import { agentPanel, expectTab, panelTab, terminalTabs } from './support/calm-panel.js'
import { seedTreeAgent, treeRow } from './support/files-tree.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV, startShellAgent } from './support/processes.js'
import { pickOption } from './support/select.js'
import { filesPanel } from './support/viewer-files.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

async function openAction(page: Page, name: string | RegExp): Promise<void> {
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button', { name }).tap()
}

test('with the Calm layout off, Processes on a phone keeps its sheet', async ({ page, request }) => {
  const id = await startShellAgent(request)
  await page.goto(`/#agents/${id}`)
  await openAction(page, /^Processes/)
  await expect(page.getByRole('dialog', { name: 'Processes' })).toBeVisible()
  await expect(agentPanel(page)).toHaveCount(0)
})

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('the right panel is a full-screen sheet with its tabs, and Back returns to the chat', async ({ page }) => {
    const { id, label } = await seedTreeAgent()
    await page.goto(`/#agents/${id}`)
    await openAction(page, 'Files')
    const panel = agentPanel(page)
    await expectTab(page, 'Files')
    const box = await panel.boundingBox()
    const viewport = page.viewportSize()
    expect(box?.width).toBe(viewport?.width)
    expect(box?.height).toBeGreaterThan((viewport?.height ?? 0) * 0.9)
    await expect(panel.getByText('Tree agent')).toBeVisible()

    const files = filesPanel(page)
    await pickOption(files.getByRole('combobox', { name: 'Root' }), 'Tree')
    const tree = files.getByRole('list', { name: 'Folder tree' })
    await tree.getByRole('button', { name: treeRow(label) }).tap()
    await tree.getByRole('button', { name: treeRow('src') }).tap()
    await tree.getByRole('button', { name: treeRow('main.ts') }).tap()
    await expect(files.getByText('export const treeGrown = true')).toBeVisible()
    await expectFitsPhone(page, 'files in the panel')

    await panelTab(page, 'Terminal').tap()
    await expect(terminalTabs(page)).toHaveCount(1)
    await expect(panel.getByRole('toolbar', { name: 'Terminal keys' })).toBeVisible()
    await expect(panel.getByRole('textbox', { name: 'Shell input', exact: true })).toBeVisible()

    await panel.getByRole('button', { name: 'Back to the chat' }).tap()
    await expect(agentPanel(page)).toHaveCount(0)
    await expect(page.getByRole('combobox', { name: 'Reply' })).toBeVisible()
  })

  test('Processes stops a shell from the panel on a phone', async ({ page, request }) => {
    const id = await startShellAgent(request)
    await page.goto(`/#agents/${id}`)
    await openAction(page, /^Processes/)
    await expectTab(page, 'Processes')
    await expect(page.getByRole('dialog', { name: 'Processes' })).toHaveCount(0)
    const row = agentPanel(page).getByTestId('shell-row')
    await expect(row).toContainText('Run the dev server')
    await expectFitsPhone(page, 'processes in the panel')
    await row.getByRole('button', { name: 'Stop Run the dev server' }).tap()
    await expect(row).toContainText('stopped')
  })
})
