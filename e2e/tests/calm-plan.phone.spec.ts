import {
  chatCard,
  dropLongPlans,
  expectStripApart,
  expectUncovered,
  LONG_PLAN,
  planList,
  planStrip,
  seedLongPlan,
} from './support/calm-plan.js'
import { expect, test } from './support/fixtures.js'
import { expectTouchTarget } from './support/phone-layout.js'

test.use({ layout: 'calm' })

test.afterEach(async ({ request }) => {
  await dropLongPlans(request)
})

test('on a phone a 150-step plan is one strip, and its list opens only from it', async ({ page }) => {
  const { taskId } = await seedLongPlan()
  await page.goto(`/#agents/${taskId}`)
  await expect(planStrip(page).getByTestId('plan-step')).toHaveText(
    `${String(LONG_PLAN.done + 1)} of ${String(LONG_PLAN.steps)}`,
  )
  await expect(planList(page)).toHaveCount(0)
  await expectStripApart(page)
  await expectUncovered(chatCard(page))
  const strip = planStrip(page).getByRole('button')
  await expectTouchTarget(strip, 'the plan strip')

  await strip.click()
  const list = planList(page)
  await expect(list).toBeVisible()
  const box = await list.boundingBox()
  const viewport = page.viewportSize()
  expect(box?.height ?? 0).toBeLessThanOrEqual((viewport?.height ?? 0) * 0.5 + 1)
  expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
  await strip.click()
  await expect(list).toHaveCount(0)
})
