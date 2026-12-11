import type { WorkspaceEntry } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { startLayout } from './support/frame.js'

test.beforeEach(async ({ context }) => {
  await startLayout(context, 'calm')
})

test('a Calm phone opens an agent alone, with nothing of a stored grid or its compact tiles', async ({
  page,
  request,
}) => {
  const title = unique('Calm phone grid')
  const id = await seedIdleAgent(title)
  const [main] = await apiData<WorkspaceEntry[]>(request, '/workspaces')
  const layout = { panels: [{ i: 'p1', agent: id, x: 0, y: 0, w: 12, h: 24 }], locked: false }
  expect((await request.put(`/api/mods/grid/layouts/${main?.id ?? ''}`, { data: { layout } })).ok()).toBe(true)
  await page.goto(`/#agents/${id}`)
  await expect(page.getByRole('main').getByRole('heading', { name: title })).toBeVisible()
  await expect(page.getByTestId('agent-grid')).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Grid layout' })).toHaveCount(0)
  await expect(page.locator('[data-grid-cell], [data-agent-frame], [data-density]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open in grid' })).toHaveCount(0)
  await expect(page.getByTestId('message-box')).toBeVisible()
})
