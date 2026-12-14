import { randomUUID } from 'node:crypto'
import type { WorkspaceEntry } from '@seti/shared'
import { terminalTabs } from './support/calm-panel.js'
import { apiData, expect, test } from './support/fixtures.js'
import { modToggle, setModEnabled } from './support/mods.js'
import { openHomeTerminal } from './support/terminal.js'

test.afterEach(async ({ request }) => {
  await setModEnabled(request, 'grid', true)
})

test("with the grid mod off a phone's Terminal tab lists only its own terminals, and Settings, Mods turns it back on", async ({
  page,
  request,
}) => {
  const [main] = await apiData<WorkspaceEntry[]>(request, '/workspaces')
  const tile = { id: randomUUID(), name: 'Desk tile', task: null }
  const layout = { panels: [{ i: 'p1', agent: null, terminal: tile, x: 0, y: 0, w: 12, h: 24 }], locked: false }
  expect((await request.put(`/api/mods/grid/layouts/${main?.id ?? ''}`, { data: { layout } })).ok()).toBe(true)
  await setModEnabled(request, 'grid', false)

  await openHomeTerminal(page)
  await expect(terminalTabs(page).filter({ hasText: 'Desk tile' })).toHaveCount(0)

  await page.goto('/#settings/mods')
  const toggle = modToggle(page, 'Grid')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.tap()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
})
