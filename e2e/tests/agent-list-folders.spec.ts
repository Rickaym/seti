import type { Page } from '@playwright/test'
import { openAgentSettings } from './support/agent-settings.js'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { agentList, needsYouList } from './support/frame.js'
import {
  folderHeading,
  folderNeedsYou,
  folderOf,
  folderPicker,
  folderSection,
  pickFolder,
  setFolder,
} from './support/list-folders.js'
import { agentRow, createWorkspace, seedAgent, switchWorkspace } from './support/workspaces.js'

const groupHeading = (page: Page, name: string) =>
  agentList(page).getByRole('heading', { name: new RegExp(`^${name}`) })

async function moveFromHeader(page: Page, folder: string): Promise<void> {
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).first().click()
  await page.getByRole('menuitem', { name: 'Move to folder' }).click()
  await pickFolder(page, folder)
}

test('a workspace with no folders keeps Running and Idle and draws no tree', async ({ page, request }) => {
  const tag = unique('plain')
  const workspace = await createWorkspace(request, `Plain ${tag}`)
  const idle = await seedAgent(`Plain idle ${tag}`, { workspaceId: workspace.id })
  const waits = await seedAgent(`Plain waits ${tag}`, { workspaceId: workspace.id, status: 'error' })
  await page.goto('/#agents')
  await switchWorkspace(page, workspace.name)
  await expect(agentRow(page, idle)).toBeVisible()
  await expect(groupHeading(page, 'Idle')).toBeVisible()
  await expect(needsYouList(page).locator(`[data-task-id="${waits}"]`)).toBeVisible()
  await expect(agentList(page).locator('[data-folder-tree]')).toHaveCount(0)
  await expect(agentList(page).locator('[data-folder]')).toHaveCount(0)
})

test('Move to folder files an agent; the folder folds, opens for its agent, renames, and Needs you stays on top', async ({
  page,
  request,
}) => {
  const tag = unique('folders')
  const workspace = await createWorkspace(request, `Folders ${tag}`)
  const filed = await seedAgent(`Filed ${tag}`, { workspaceId: workspace.id })
  const loose = await seedAgent(`Loose ${tag}`, { workspaceId: workspace.id })
  const waits = await seedAgent(`Waits ${tag}`, { workspaceId: workspace.id, status: 'error' })
  await page.goto(`/#agents/${filed}`)
  await expect(agentRow(page, filed)).toBeVisible()
  await expect(groupHeading(page, 'Idle')).toBeVisible()

  await moveFromHeader(page, 'Customers')
  await expect(toasts(page).filter({ hasText: `Moved "Filed ${tag}" to Customers` })).toBeVisible()
  await expect(folderSection(page, 'Customers').locator(`[data-task-id="${filed}"]`)).toBeVisible()
  await expect(groupHeading(page, 'Idle')).toHaveCount(0)
  await expect(
    agentList(page).getByRole('group', { name: 'No folder' }).locator(`[data-task-id="${loose}"]`),
  ).toBeVisible()
  expect(await folderOf(request, filed)).toBe('Customers')

  await setFolder(request, waits, 'customers')
  await expect(needsYouList(page).locator(`[data-task-id="${waits}"]`)).toBeVisible()
  await expect(folderSection(page, 'Customers').locator(`[data-task-id="${waits}"]`)).toHaveCount(0)
  await expect(folderNeedsYou(page, 'Customers')).toHaveText('1')
  await expect(folderHeading(page, 'Customers')).toContainText('Customers2')

  await folderHeading(page, 'Customers').click()
  await expect(folderHeading(page, 'Customers')).toHaveAttribute('aria-expanded', 'false')
  await expect(agentRow(page, filed)).toBeHidden()
  await expect(folderNeedsYou(page, 'Customers'), 'a folded folder keeps its mark').toHaveText('1')
  await page.goto(`/#agents/${loose}`)
  await page.reload()
  await expect(folderHeading(page, 'Customers'), 'the fold is kept').toHaveAttribute('aria-expanded', 'false')
  await page.goto(`/#agents/${filed}`)
  await expect(folderHeading(page, 'Customers'), 'going to its agent opens it').toHaveAttribute('aria-expanded', 'true')
  await expect(agentRow(page, filed)).toBeVisible()

  const dialog = await openAgentSettings(page)
  await dialog.getByRole('button', { name: 'Move to folder, now Customers' }).click()
  await expect(folderPicker(page).getByRole('option', { name: 'No folder' })).toBeVisible()
  await pickFolder(page, 'Customers/Acme')
  await page.keyboard.press('Escape')
  await expect(folderSection(page, 'Customers/Acme').locator(`[data-task-id="${filed}"]`)).toBeVisible()
  await expect(folderSection(page, 'Customers').locator('[data-folder="customers/acme"]')).toBeVisible()

  await folderSection(page, 'Customers').locator(':scope > [data-folder-heading]').hover()
  await folderSection(page, 'Customers').getByRole('button', { name: 'Folder actions: Customers', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const name = agentList(page).getByRole('textbox', { name: 'Folder name' })
  await expect(name).toBeFocused()
  await name.fill('Clients')
  await page.keyboard.press('Enter')
  await expect(folderSection(page, 'Clients/Acme').locator(`[data-task-id="${filed}"]`)).toBeVisible()
  await expect(folderSection(page, 'Customers')).toHaveCount(0)
  expect(await folderOf(request, filed)).toBe('Clients/Acme')
  expect(await folderOf(request, waits)).toBe('Clients')
  await expect(needsYouList(page).locator(`[data-task-id="${waits}"]`)).toBeVisible()
})

test('dragging a row onto a folder files it, and below the folders takes it out', async ({ page, request }) => {
  const tag = unique('drag')
  const workspace = await createWorkspace(request, `Drag ${tag}`)
  const filed = await seedAgent(`Dragged in ${tag}`, { workspaceId: workspace.id })
  const loose = await seedAgent(`Dragged out ${tag}`, { workspaceId: workspace.id })
  await setFolder(request, filed, 'Ops')
  await page.goto('/#agents')
  await switchWorkspace(page, workspace.name)
  await expect(folderSection(page, 'Ops').locator(`[data-task-id="${filed}"]`)).toBeVisible()

  await agentRow(page, loose).locator('button[data-row-nav]').dragTo(folderHeading(page, 'Ops'))
  await expect(folderSection(page, 'Ops').locator(`[data-task-id="${loose}"]`)).toBeVisible()
  await expect.poll(async () => folderOf(request, loose)).toBe('Ops')

  await agentRow(page, filed)
    .locator('button[data-row-nav]')
    .dragTo(agentList(page).locator('[data-folder-tree]'), { targetPosition: { x: 40, y: 2 } })
  await expect.poll(async () => folderOf(request, filed)).toBeNull()
  await expect(
    agentList(page).getByRole('group', { name: 'No folder' }).locator(`[data-task-id="${filed}"]`),
  ).toBeVisible()
})
