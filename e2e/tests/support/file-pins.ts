import type { APIRequestContext, Page } from '@playwright/test'
import { expect } from './fixtures.js'
import { filesPanel } from './viewer-files.js'

/** The Pinned group at the top of an agent's Files. */
export const pinnedGroup = (page: Page) => filesPanel(page).getByRole('region', { name: 'Pinned files' })

/** A file's row in the list under Pinned, by its name. */
export const listRow = (page: Page, name: string) =>
  filesPanel(page).getByRole('list', { name: 'Files' }).getByRole('listitem').filter({ hasText: name })

/** A pinned file's row, by its name. */
export const pinnedRow = (page: Page, name: string) => pinnedGroup(page).getByRole('listitem').filter({ hasText: name })

/** Pins a file of the agent's working folder through the API, as another device would. */
export async function pinThroughApi(request: APIRequestContext, taskId: string, rel: string): Promise<void> {
  const res = await request.post(`/api/tasks/${taskId}/file-pins`, { data: { root: 'cwd', path: rel } })
  expect(res.status(), await res.text()).toBe(200)
}
