import type { Page } from '@playwright/test'
import type { WorkspaceEntry } from '@seti/shared'
import { startCalm, tokenColour } from './support/calm-layout.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { grid, panelOf, startAgent, toolbar } from './support/grid.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const empty = (page: Page) => grid(page).locator('[data-grid-empty]')

/** Lays out an agent and an empty panel, then turns the grid on: Calm's toggle is on Home. */
async function placeAgentAndEmpty(page: Page, title: string, calm = false): Promise<void> {
  const id = await startAgent(page.request, title)
  const [main] = await apiData<WorkspaceEntry[]>(page.request, '/workspaces')
  const panels = [
    { i: 'p1', agent: id, x: 0, y: 0, w: 6, h: 24 },
    { i: 'p2', agent: null, x: 6, y: 0, w: 6, h: 24 },
  ]
  const layout = { panels, locked: false }
  const put = await page.request.put(`/api/mods/grid/layouts/${main?.id ?? ''}`, { data: { layout } })
  expect(put.ok()).toBe(true)
  if (calm) {
    await page.goto('/#home')
    const layouts = page.getByRole('main').getByRole('group', { name: 'Agent layouts' })
    await layouts.getByRole('button', { name: 'Grid', exact: true }).click()
    await expect.poll(() => new URL(page.url()).hash).toBe('#agents')
  } else {
    await page.goto(`/#agents/${id}`)
    await expect(page.getByRole('main').getByRole('heading', { name: title })).toBeVisible()
    await page.getByRole('button', { name: 'Grid', exact: true }).click()
  }
  await expect(panelOf(page, title)).toHaveCount(1)
}

test('with the Calm layout off grid panels stay square with outlined toolbar buttons', async ({ page }) => {
  await placeAgentAndEmpty(page, unique('Classic grid'))
  await expect(grid(page).locator('[data-grid-cell]').first()).toHaveCSS('border-top-left-radius', '0px')
  await expect(empty(page)).toHaveCSS('border-top-style', 'solid')
  const tidy = toolbar(page).getByRole('button', { name: 'Tidy' })
  await expect(tidy).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

test('Calm grid panels are rounded columns with their own reply box beside a dashed empty panel', async ({ page }) => {
  await startCalm(page)
  const title = unique('Calm grid')
  await placeAgentAndEmpty(page, title, true)
  const panel = panelOf(page, title).locator('[data-grid-cell]')
  await expect(panel).toHaveCSS('border-top-left-radius', '14px')
  await expect(panel.locator('[data-composer]')).toBeVisible()
  await expect(empty(page)).toHaveCSS('border-top-style', 'dashed')
  await expect(empty(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(grid(page)).toHaveCSS('background-color', await tokenColour(page, '--background'))
  const tidy = toolbar(page).getByRole('button', { name: 'Tidy' })
  await expect(tidy).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const lock = toolbar(page).getByRole('button', { name: 'Lock' })
  await lock.click()
  await expect(lock).toHaveAttribute('aria-pressed', 'true')
  await expect(lock).toHaveCSS('background-color', await tokenColour(page, '--accent'))
  await lock.click()
  await page.keyboard.press('Alt+g')
  await expect(grid(page)).toHaveCount(0)
})
