import { agentPanel } from './support/calm-panel.js'
import {
  agentHeader,
  chatCard,
  dropLongPlans,
  expectUncovered,
  headerPlan,
  LONG_LEAD,
  LONG_PLAN,
  LONG_SHORT,
  oldPlanStrip,
  planList,
  seedLongPlan,
} from './support/calm-plan.js'
import { expect, test } from './support/fixtures.js'
import { expectTouchTarget } from './support/phone-layout.js'

test.use({ layout: 'calm' })

test.afterEach(async () => {
  await dropLongPlans()
})

test("on a phone the plan's count sits beside the state and opens the plan as a bottom sheet", async ({ page }) => {
  const { taskId } = await seedLongPlan()
  await page.goto(`/#agents/${taskId}`)
  const item = headerPlan(page)
  await expect(item).toHaveText(LONG_SHORT)
  await expect(agentHeader(page)).toContainText(new RegExp(`Needs you\\W+${LONG_SHORT}`, 'u'))
  await expect(oldPlanStrip(page)).toHaveCount(0)
  await expect(planList(page)).toHaveCount(0)
  await expectUncovered(chatCard(page))
  await expectTouchTarget(item, 'the plan count')

  await item.click()
  const list = planList(page)
  await expect(list).toBeVisible()
  await expect(list.getByTestId('plan-lead')).toHaveText(`Now: ${LONG_LEAD}`)
  await expect(list.getByTestId('todo-row')).toHaveCount(LONG_PLAN.steps)
  const box = await list.boundingBox()
  const viewport = page.viewportSize()
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThanOrEqual((viewport?.height ?? 0) - 1)
  expect(box?.height ?? 0).toBeLessThanOrEqual((viewport?.height ?? 0) * 0.5 + 1)
  expect(await list.getByTestId('plan-list').evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
  await list.getByRole('button', { name: 'Close plan' }).click()
  await expect(list).toHaveCount(0)
})

test('on a phone the Requests panel has one header and one way back', async ({ page }) => {
  const { taskId } = await seedLongPlan()
  await page.goto(`/#agents/${taskId}`)
  await page.getByRole('button', { name: /^Answer \d+ requests?$/ }).tap()
  const panel = agentPanel(page)
  await expect(panel.locator('[data-request-card]').first()).toBeVisible()
  await expect(panel.getByText('Requests', { exact: true })).toHaveCount(1)
  await expect(panel.getByRole('button', { name: /^(Close|Back)/ })).toHaveCount(1)
  await panel.getByRole('button', { name: 'Back to the chat' }).tap()
  await expect(panel.locator('[data-request-card]')).toHaveCount(0)
})
