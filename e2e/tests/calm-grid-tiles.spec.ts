import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task, WorkspaceEntry } from '@seti/shared'
import { expectNoOverlap } from './support/calm-header.js'
import { LAYOUT_KEY, tokenColour } from './support/calm-layout.js'
import { dropLongPlans, LONG_SHORT, oldPlanStrip, seedLongPlan } from './support/calm-plan.js'
import { FAIL_PROMPT, HOLD_PROMPT } from './support/fake-claude.js'
import { PERMISSION_DONE } from './support/fake-permission.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { openTileSettings, startLayout, tileHeader, tileState } from './support/frame.js'
import { grid, items, panelOf, toolbar } from './support/grid.js'
import { limitedAgent } from './support/limit-wait.js'
import { linkManyPrs, mockManyStatuses, startAgent } from './support/many-prs.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { deployingAgent } from './support/requests.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const LONG = 'with a title long enough to run past the header of any grid tile at all'

interface Agent {
  id: string
  title: string
}

async function posted(request: APIRequestContext, label: string, prompt: string): Promise<Agent> {
  const title = unique(label)
  const response = await request.post('/api/tasks', { data: { title, prompt: `Please ${prompt}`, sandbox: false } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  return { id: ((await response.json()) as Envelope<Task>).data.id, title }
}

/** Six agents in different states: several PRs and a long title, waiting, running, failed. */
async function sixAgents(page: Page, request: APIRequestContext): Promise<Agent[]> {
  await mockManyStatuses(page, 3)
  const prs = await startAgent(request, `PRs ${LONG}`)
  await linkManyPrs(prs.id, 3)
  const deploy = await deployingAgent(request, 'Tile permission')
  const failed = await posted(request, 'Tile failed', `${FAIL_PROMPT} boom ${unique('once')}`)
  const running = await posted(request, 'Tile running', HOLD_PROMPT)
  const limited = await limitedAgent(request, 'Tile limit')
  const idle = await startAgent(request, 'Tile idle')
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${failed.id}`)).status).toBe('error')
  return [prs, { id: deploy.id, title: deploy.title }, failed, running, { id: limited.id, title: limited.title }, idle]
}

/** Turns the grid on: Calm's toggle is on Home, the classic one in the agent's header. */
async function showGrid(page: Page, first: string, calm: boolean): Promise<void> {
  if (calm) {
    await page.goto('/#home')
    const layouts = page.getByRole('main').getByRole('group', { name: 'Agent layouts' })
    await layouts.getByRole('button', { name: 'Grid', exact: true }).click()
    return
  }
  await page.goto(`/#agents/${first}`)
  if ((await grid(page).count()) === 0) {
    await page.getByRole('button', { name: 'Grid', exact: true }).click()
  }
}

/** Lays the agents out in the main workspace's grid, three to a row, and opens it. */
async function openGrid(page: Page, request: APIRequestContext, agents: readonly Agent[], calm = true): Promise<void> {
  const across = agents.length <= 2 ? 2 : 3
  const w = 12 / across
  const panels = agents.map((agent, n) => ({
    i: `t${String(n)}`,
    agent: agent.id,
    x: (n % across) * w,
    y: Math.floor(n / across) * 12,
    w,
    h: 12,
  }))
  const [main] = await apiData<WorkspaceEntry[]>(request, '/workspaces')
  const layout = { panels, locked: false }
  const put = await request.put(`/api/mods/grid/layouts/${main?.id ?? ''}`, { data: { layout } })
  expect(put.ok(), 'PUT the grid layout').toBe(true)
  await showGrid(page, agents[0]?.id ?? '', calm)
  await expect(items(page)).toHaveCount(agents.length)
}

/** The tile of an agent, made live by focusing it so its header and chat render. */
async function liveTile(page: Page, title: string): Promise<Locator> {
  const tile = panelOf(page, title)
  await tile.scrollIntoViewIfNeeded()
  await tile.locator('[data-grid-cell]').click({ position: { x: 4, y: 60 } })
  await expect(tileHeader(tile)).toBeVisible()
  return tile
}

/** Takes an agent's tile out of the grid through its header's More menu. */
async function removeTile(page: Page, title: string): Promise<void> {
  const tile = await liveTile(page, title)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await tileHeader(tile).getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menu').getByRole('menuitem', { name: 'Remove from grid' }).click()
  await expect(panelOf(page, title)).toHaveCount(0)
}

test.describe('in the Calm layout', () => {
  test.beforeEach(async ({ context }) => {
    await startLayout(context, 'calm')
  })

  test.afterEach(async () => {
    await dropLongPlans()
  })

  test('Calm grid tiles carry the compact Calm header, chat and message box', async ({ page, request }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1920, height: 1080 })
    const agents = await sixAgents(page, request)
    await openGrid(page, request, agents)
    const [prs, deploy] = agents
    if (prs === undefined || deploy === undefined) {
      throw new Error('the agents did not start')
    }

    for (const agent of agents) {
      const tile = await liveTile(page, agent.title)
      const header = tileHeader(tile)
      await expect(header.locator('[data-slot="crumb"] h2')).toHaveText(agent.title)
      await expect(tileState(page, tile).locator('[data-glyph]')).toBeVisible()
      await expect(header.getByRole('button', { name: 'More actions' })).toHaveCount(1)
      await expect(header.getByRole('button', { name: 'Agent settings' })).toHaveCount(0)
      await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      expect((await header.boundingBox())?.height).toBeLessThanOrEqual(41)
    }
    await expect(grid(page).locator('[data-slot="badge"]')).toHaveCount(0)
    await expect(grid(page).getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
    const bars = grid(page).locator('[data-panel-bar]')
    await expect(bars.first()).toBeVisible()
    for (const bar of await bars.all()) {
      await expect(bar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    }

    const prTile = await liveTile(page, prs.title)
    await expect(tileHeader(prTile).locator('[data-pr-chip]')).toHaveCount(1)
    await expect(tileHeader(prTile).getByRole('button', { name: '2 more pull requests' })).toBeVisible()

    await tileHeader(prTile).getByRole('button', { name: 'More actions' }).click()
    const menu = page.getByRole('menu')
    for (const row of ['Files', 'Settings', 'Swap agent', 'Open alone', 'Remove from grid']) {
      await expect(menu.getByRole('menuitem', { name: row, exact: true })).toBeVisible()
    }
    await expect(menu.getByRole('separator')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await openTileSettings(page, prTile)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    const reply = `Tile reply ${unique('m')}`
    await prTile.getByRole('combobox', { name: 'Reply' }).fill(reply)
    await prTile.getByRole('combobox', { name: 'Reply' }).press('Enter')
    await expect(prTile.getByText(reply)).toBeVisible()
    await expect(prTile.getByText('Done.', { exact: true })).toHaveCount(2)

    const deployTile = await liveTile(page, deploy.title)
    const cell = deployTile.locator('[data-grid-cell]')
    await expect(cell).toHaveCSS('background-color', await tokenColour(page, '--card'))
    await expect(tileState(page, deployTile).locator('[data-glyph="blocked"]')).toBeVisible()
    await deployTile.getByRole('button', { name: 'Allow', exact: true }).click()
    await expect(deployTile.getByText(PERMISSION_DONE)).toBeVisible()

    await removeTile(page, prs.title)
    await expect(items(page)).toHaveCount(agents.length - 1)
  })

  test('a Calm tile header never overlaps itself with six, four or two tiles', async ({ page, request }) => {
    test.setTimeout(180_000)
    const agents = await sixAgents(page, request)
    await openGrid(page, request, agents)
    for (const count of [6, 4, 2]) {
      for (const gone of agents.slice(count, count + 2)) {
        await removeTile(page, gone.title)
      }
      await toolbar(page).getByRole('button', { name: 'Tidy', exact: true }).click()
      await expect(items(page)).toHaveCount(count)
      for (const width of [1280, 1920]) {
        await page.setViewportSize({ width, height: 1000 })
        for (const agent of agents.slice(0, Math.min(count, 3))) {
          const tile = await liveTile(page, agent.title)
          await expectNoOverlap(tileHeader(tile), `${String(count)} tiles at ${String(width)}px, ${agent.title}`)
        }
      }
    }
  })
  test('a Calm tile shows its plan as "N/M" in its header and no strip over its box', async ({ page, request }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1280, height: 900 })
    const planned = await seedLongPlan(unique('Tile plan'))
    const others = await Promise.all(
      ['Tile one', 'Tile two', 'Tile three'].map(async (name) => startAgent(request, name)),
    )
    await openGrid(page, request, [{ id: planned.taskId, title: planned.title }, ...others])
    const tile = await liveTile(page, planned.title)
    const item = tileHeader(tile).getByTestId('header-plan')
    await expect(item.getByTestId('plan-count')).toHaveText(LONG_SHORT)
    await expect(item.getByTestId('plan-progress')).toHaveCount(0)
    await expect(oldPlanStrip(page)).toHaveCount(0)
    await expectNoOverlap(tileHeader(tile), 'four tiles at 1280px with a plan')
    await item.click()
    await expect(page.getByRole('dialog', { name: 'Plan' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('four-tiles.png') })
  })
})

test('with the Calm layout off a grid tile keeps its classic header', async ({ page, request, context }) => {
  await startLayout(context, 'classic')
  await page.addInitScript((key) => {
    localStorage.setItem(key, 'classic')
  }, LAYOUT_KEY)
  const agent = await startAgent(request, 'Classic tile')
  await openGrid(page, request, [agent], false)
  const tile = await liveTile(page, agent.title)
  await expect(tileState(page, tile)).toBeVisible()
  await expect(tileHeader(tile).locator('[data-slot="crumb"]')).toHaveCount(0)
  await expect(tileHeader(tile).getByRole('button', { name: 'Agent settings' })).toBeVisible()
  await expect(tile.locator('[data-density="compact"] [data-testid="message-box"]')).toHaveCount(0)
})
