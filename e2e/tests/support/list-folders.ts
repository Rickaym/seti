import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { TaskListEntry } from '@seti/shared'
import { apiData, expect } from './fixtures.js'
import { agentList } from './frame.js'

/** A folder of the agent list by its path: its heading and what it holds. */
export const folderSection = (page: Page, path: string): Locator =>
  agentList(page).getByRole('region', { name: `Folder ${path}`, exact: true })

/** A folder's heading button, which folds it; its name starts the button's name. */
export const folderHeading = (page: Page, path: string): Locator =>
  folderSection(page, path).locator(':scope > [data-folder-heading] > button[data-row-nav]')

/** The diamond and count of a folder's agents that need the user. */
export const folderNeedsYou = (page: Page, path: string): Locator =>
  folderHeading(page, path).locator('[data-folder-needs-you]')

/** The open Move to folder picker: the desktop popover or the phone sheet. */
export const folderPicker = (page: Page): Locator => page.getByRole('dialog', { name: 'Move to folder' })

/** Types a folder into the open picker and applies it with Enter. */
export async function pickFolder(page: Page, folder: string): Promise<void> {
  const picker = folderPicker(page)
  const field = picker.getByRole('combobox', { name: 'Folder name' })
  await expect(field).toBeFocused()
  await field.fill(folder)
  await expect(picker.getByRole('option').first()).toContainText(folder)
  await page.keyboard.press('Enter')
  await expect(picker).toBeHidden()
}

/** The agent's folder as the server lists it. */
export async function folderOf(request: APIRequestContext, id: string): Promise<string | null | undefined> {
  return (await apiData<TaskListEntry[]>(request, '/tasks')).find((task) => task.id === id)?.folder
}

/** Puts an agent in a folder through the API, as another device would. */
export async function setFolder(request: APIRequestContext, id: string, folder: string | null): Promise<void> {
  const response = await request.patch(`/api/tasks/${id}`, { data: { folder } })
  expect(response.ok(), `PATCH folder of ${id}`).toBe(true)
}
