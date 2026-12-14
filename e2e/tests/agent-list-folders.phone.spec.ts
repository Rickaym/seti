import { expect, test, unique } from './support/fixtures.js'
import { agentList, needsYouList } from './support/frame.js'
import {
  folderHeading,
  folderNeedsYou,
  folderOf,
  folderSection,
  pickFolder,
  setFolder,
} from './support/list-folders.js'
import { tapMoreAction } from './support/phone-agent.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { agentRow, createWorkspace, seedAgent, workspaceItem, workspaceSwitcher } from './support/workspaces.js'

test('on a phone the actions sheet files an agent, and the folder folds and renames at touch size', async ({
  page,
  request,
}) => {
  const tag = unique('phone folders')
  const workspace = await createWorkspace(request, `Phone folders ${tag}`)
  const filed = await seedAgent(`Phone filed ${tag}`, { workspaceId: workspace.id })
  const waits = await seedAgent(`Phone waits ${tag}`, { workspaceId: workspace.id, status: 'error' })
  await page.goto(`/#agents/${filed}`)
  await tapMoreAction(page, 'Move to folder')
  await pickFolder(page, 'Ops')
  await expect.poll(async () => folderOf(request, filed)).toBe('Ops')
  await setFolder(request, waits, 'Ops')

  await page.goto('/#agents')
  if ((await workspaceSwitcher(page).getAttribute('aria-label')) !== `Workspace: ${workspace.name}`) {
    await workspaceSwitcher(page).tap()
    await workspaceItem(page, workspace.name).tap()
  }
  await expect(workspaceSwitcher(page)).toHaveAccessibleName(`Workspace: ${workspace.name}`)
  await expect(needsYouList(page).locator(`[data-task-id="${waits}"]`)).toBeVisible()
  await expect(folderSection(page, 'Ops').locator(`[data-task-id="${filed}"]`)).toBeVisible()
  await expect(folderNeedsYou(page, 'Ops')).toHaveText('1')
  await expectTouchTarget(folderHeading(page, 'Ops'), 'folder heading')
  await expectTouchTarget(agentRow(page, filed).locator('button[data-row-nav]'), 'row in a folder')
  await expectFitsPhone(page, 'agent list with a folder')

  await folderHeading(page, 'Ops').tap()
  await expect(agentRow(page, filed)).toBeHidden()
  await expect(folderNeedsYou(page, 'Ops')).toHaveText('1')
  await folderHeading(page, 'Ops').tap()
  await expect(agentRow(page, filed)).toBeVisible()

  await folderSection(page, 'Ops').getByRole('button', { name: 'Folder actions: Ops', exact: true }).tap()
  const rename = page.getByRole('menuitem', { name: 'Rename' })
  await expectTouchTarget(rename)
  await rename.tap()
  const name = agentList(page).getByRole('textbox', { name: 'Folder name' })
  await expect(name).toBeFocused()
  await name.fill('Infra')
  await page.keyboard.press('Enter')
  await expect(folderSection(page, 'Infra').locator(`[data-task-id="${filed}"]`)).toBeVisible()
  expect(await folderOf(request, waits)).toBe('Infra')
  await expectFitsPhone(page, 'agent list after a rename')
})
