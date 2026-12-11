import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task, WorkspaceEntry, WorkspaceGrid } from '@seti/shared'
import { pickMore } from './calm-header.js'
import { apiData, expect } from './fixtures.js'
import { calmFrame } from './frame.js'

/** Starts an agent on the fake Claude Code, which answers each message with "Done.". */
export async function startAgent(request: APIRequestContext, title: string): Promise<string> {
  const response = await request.post('/api/tasks', {
    data: { title, prompt: `Please greet as ${title}`, sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
  return id
}

/** Puts the open agent in the grid: its header's button, or the header's More menu in Calm. */
export async function openInGrid(page: Page): Promise<void> {
  if (calmFrame(page)) {
    await pickMore(page, 'Open in grid')
    return
  }
  await page.getByRole('button', { name: 'Open in grid' }).click()
}

export const grid = (page: Page) => page.getByTestId('agent-grid')

/** Turns the grid on or off from the Agents page: its header toggle, or Alt+G in Calm. */
export async function toggleGrid(page: Page): Promise<void> {
  if (calmFrame(page)) {
    const want = (await grid(page).count()) === 0 ? 1 : 0
    await expect(async () => {
      if ((await grid(page).count()) !== want) {
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur()
          }
        })
        await page.keyboard.press('Alt+g')
      }
      await expect(grid(page)).toHaveCount(want, { timeout: 2000 })
    }).toPass()
    return
  }
  await page.getByRole('button', { name: 'Grid', exact: true }).click()
}

/** Whether the grid is on: the header toggle's state, or the grid on screen in Calm. */
export async function expectGridOn(page: Page, on: boolean): Promise<void> {
  if (calmFrame(page)) {
    await expect(grid(page)).toHaveCount(on ? 1 : 0)
    return
  }
  await expect(page.getByRole('button', { name: 'Grid', exact: true })).toHaveAttribute('aria-pressed', String(on))
}
export const items = (page: Page) => page.locator('[data-grid-item]')
export const panelOf = (page: Page, title: string) =>
  items(page).filter({ has: page.getByRole('heading', { name: title, exact: true }) })
export const focusedPanel = (page: Page) => page.locator('[data-grid-panel][data-grid-focused="true"]')
export const status = (page: Page) => page.locator('#agent-grid-announcer')
export const toolbar = (page: Page) => page.getByRole('group', { name: 'Grid layout' })

export async function boxOf(locator: Locator) {
  const found = await locator.boundingBox()
  expect(found, 'bounding box').not.toBeNull()
  return found ?? { x: 0, y: 0, width: 0, height: 0 }
}

/** The first workspace's grid as the server keeps it. */
export async function mainGrid(request: APIRequestContext): Promise<WorkspaceGrid | undefined> {
  const [main] = await apiData<WorkspaceEntry[]>(request, '/workspaces')
  return (await apiData<WorkspaceGrid[]>(request, '/mods/grid/layouts')).find((g) => g.workspace_id === main?.id)
}

/** A panel's place and size in grid units, as [x, y, w, h]. */
export const rectOf = async (item: Locator) =>
  item.evaluate((element) => ['x', 'y', 'w', 'h'].map((key) => Number(element.getAttribute(`data-${key}`))))
