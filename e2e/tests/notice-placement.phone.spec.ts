import type { Locator, Page } from '@playwright/test'
import { expect, test, unique } from './support/fixtures.js'
import { statusBar } from './support/frame.js'
import { startAgent } from './support/grid.js'
import { failureShows } from './support/notice-placement.js'
import { askers, bar, settle } from './support/notices-phone.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { clearScenario } from './support/workspace-notify.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

let agents: string[] = []

test.afterEach(async ({ request }) => {
  await settle(request, agents)
  await clearScenario(request, agents)
  agents = []
})

/** The gap the bar keeps above what lies under it, the stack's card gap. */
const GAP = 12

/** Expects the bar to settle `GAP` above `below`, give or take a pixel. */
async function expectAbove(page: Page, below: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const [mine, under] = [await bar(page).boundingBox(), await below.boundingBox()]
      return Math.abs(Math.round((under?.y ?? 0) - ((mine?.y ?? 0) + (mine?.height ?? 0))) - GAP)
    })
    .toBeLessThanOrEqual(1)
}

test('on a phone the bar floats a gap above the reply box, a failure included', async ({ page, request }) => {
  const solo = await startAgent(request, unique('Placement phone'))
  agents = [solo]
  await page.goto(`/#agents/${solo}`)
  agents.push(...(await askers(request, 1)))
  await expect(bar(page)).toBeVisible()
  await expectAbove(page, page.locator('[data-composer]').first())
  agents.push(await failureShows(page, request))
  await expect(bar(page)).toHaveAttribute('data-notice-tone', 'failure')
  await expectAbove(page, page.locator('[data-composer]').first())
})

test('on a phone the bar floats a gap above the status bar with no reply box', async ({ page, request }) => {
  await page.goto('/#agents')
  agents = await askers(request, 1)
  await expect(bar(page)).toBeVisible()
  await expectAbove(page, statusBar(page))
  await page.goto('/#settings')
  await expectAbove(page, statusBar(page))
})
