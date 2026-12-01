import type { Page } from '@playwright/test'
import { expect, test, unique } from './support/fixtures.js'
import { startAgent } from './support/grid.js'
import { expectCoversNothing, failureShows, gapAbove, stack, statusBar } from './support/notice-placement.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { clearScenario } from './support/workspace-notify.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

let agents: string[] = []

test.afterEach(async ({ request }) => {
  await clearScenario(request, agents)
  agents = []
})

/** Expects the banners to rest on the status bar, in the room the layout keeps for them. */
async function expectOnStatusBar(page: Page): Promise<void> {
  await expect
    .poll(async () => Math.abs(await gapAbove(page, statusBar(page))), {
      message: 'the banners rest on the status bar',
    })
    .toBeLessThanOrEqual(1)
  await expectCoversNothing(page)
}

test('on a phone the banners sit between the reply box and the status bar', async ({ page, request }) => {
  const solo = await startAgent(request, unique('Placement phone'))
  agents = [solo]
  await page.goto(`/#agents/${solo}`)
  agents.push(await failureShows(page, request))
  await expectOnStatusBar(page)
  const reply = await page.locator('[data-composer]').boundingBox()
  const banners = await stack(page).boundingBox()
  expect(Math.round((banners?.y ?? 0) - ((reply?.y ?? 0) + (reply?.height ?? 0))), 'right under the reply box').toBe(0)
})

test('on a phone the banners sit just above the status bar with no reply box', async ({ page, request }) => {
  await page.goto('/#agents')
  agents = [await failureShows(page, request)]
  await expectOnStatusBar(page)
  await page.goto('/#settings')
  await expectOnStatusBar(page)
})
