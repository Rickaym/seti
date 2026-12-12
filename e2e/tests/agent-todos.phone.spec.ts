import type { Locator } from '@playwright/test'
import { headerPlan, planList } from './support/calm-plan.js'
import { paths } from './support/env.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectTouchTarget } from './support/phone-layout.js'
import { SEEDS, seedTask } from './support/subtasks.js'

const labels = async (locator: Locator) => locator.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))

test("a phone opens the agent's todos full width from its header", async ({ page }) => {
  const id = await seedTask(unique('Phone todos'), paths.checkout, SEEDS.todos())
  await page.goto(`/#agents/${id}`)
  const item = headerPlan(page)
  await expect(item).toHaveText('1/3')
  await expectTouchTarget(item)
  await item.tap()
  const list = planList(page)
  await expect(list).toBeVisible()
  const width = page.viewportSize()?.width ?? 0
  expect((await list.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(width - 1)
  await expect(list.getByTestId('plan-lead')).toHaveText('Now: Fixing the bug')
  const rows = list.getByTestId('todo-row')
  await expect(rows).toHaveText(['Fixing the bug', 'Run the tests', 'Read the code'])
  await expect
    .poll(async () => labels(rows.getByRole('img')))
    .toEqual(['in progress; the agent is idle', 'pending', 'completed'])
  await expect(rows.last().getByText('Read the code')).toHaveCSS('text-decoration-line', 'line-through')
})
