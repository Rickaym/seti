import type { Page } from '@playwright/test'
import { fakeEa } from './support/fake-ea.js'
import { expect, test, unique } from './support/fixtures.js'
import { statusBar } from './support/frame.js'
import { items, panelOf, startAgent, toolbar, openInGrid } from './support/grid.js'
import {
  expectCoversNothing,
  expectScrollsInMain,
  expectSitsLow,
  expectSitsOn,
  failureShows,
  gapAbove,
} from './support/notice-placement.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { clearScenario } from './support/workspace-notify.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true, permissions: ['microphone'] })

let agents: string[] = []

test.afterEach(async ({ request }) => {
  await clearScenario(request, agents)
  agents = []
})

const composer = (page: Page) => page.locator('[data-composer]')

test('beside an agent the stack sits just above its reply box and follows a growing draft', async ({
  page,
  request,
}) => {
  const solo = await startAgent(request, unique('Placement solo'))
  agents = [solo]
  await page.goto(`/#agents/${solo}`)
  agents.push(await failureShows(page, request))
  await expectSitsOn(page, composer(page))
  await expectCoversNothing(page)
  const before = await gapAbove(page, statusBar(page))
  const field = composer(page).locator('textarea')
  await field.click()
  for (const line of ['one', 'two', 'three', 'four']) {
    await field.pressSequentially(line)
    await page.keyboard.press('Shift+Enter')
  }
  await expectSitsOn(page, composer(page))
  await expectCoversNothing(page)
  expect(await gapAbove(page, statusBar(page)), 'the stack rose with the draft').toBeGreaterThan(before)
})

test('with nothing beneath it the stack sits just above the bottom of the page', async ({ page, request }) => {
  await page.goto('/#settings')
  agents = [await failureShows(page, request)]
  await expectSitsLow(page)
  await expectCoversNothing(page)
})

test('on the start screen the stack keeps low and clears the centred box only where they meet', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/#agents')
  agents = [await failureShows(page, request)]
  await expectSitsLow(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expectSitsLow(page)
  await page.setViewportSize({ width: 1440, height: 520 })
  await expectSitsOn(page, composer(page))
  await expectCoversNothing(page)
})

test('on the start screen a stack with room for all of it on neither side of the box scrolls', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 640 })
  await page.goto('/#agents')
  for (let shown = 0; shown < 3; shown++) {
    agents.push(await failureShows(page, request))
  }
  await expectScrollsInMain(page)
  await expectCoversNothing(page)
})

test('in a grid the stack clears the bottom right panel only, however many panels show', async ({ page, request }) => {
  test.setTimeout(90_000)
  const titles = [1, 2, 3, 4].map((n) => unique(`Placement grid ${String(n)}`))
  for (const title of titles) {
    agents.push(await startAgent(request, title))
  }
  await page.goto(`/#agents/${agents[0] ?? ''}`)
  await openInGrid(page)
  await expect(items(page)).toHaveCount(1)
  await page.goto(`/#agents/${agents[1] ?? ''}`)
  await expect(items(page)).toHaveCount(2)
  agents.push(await failureShows(page, request))
  const corner = (title: string) => panelOf(page, title).locator('[data-composer]')
  await expectSitsOn(page, corner(titles[1] ?? ''))
  for (const [index, id] of agents.slice(2, 4).entries()) {
    await page.goto(`/#agents/${id}`)
    await expect(items(page)).toHaveCount(index + 3)
  }
  await expect(items(page)).toHaveCount(4)
  await toolbar(page).getByRole('button', { name: 'Tidy', exact: true }).click()
  await expectSitsOn(page, corner(titles[3] ?? ''))
  await expectCoversNothing(page)
})

test('during an EA call the stack sits just above the call controls', async ({ page, request }) => {
  await page.route('**/api/ea/health', async (route) =>
    route.fulfill({ json: { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true } }),
  )
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  await fakeEa(page)
  await page.goto('/#ea')
  agents = [await failureShows(page, request)]
  await expectSitsOn(page, composer(page))
  await expectCoversNothing(page)
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Call', exact: true }).click()
  const card = main.getByRole('region', { name: 'Live call' })
  await expect(card).toBeVisible()
  await expectSitsOn(page, card)
  await expectCoversNothing(page)
})
