import { messageBox } from './support/calm-chat.js'
import { agentPanel } from './support/calm-panel.js'
import {
  chatCard,
  dropLongPlans,
  expectStripApart,
  expectUncovered,
  framesBetween,
  LONG_PLAN,
  planList,
  planStrip,
  seedLongPlan,
} from './support/calm-plan.js'
import { expect, test } from './support/fixtures.js'

test.use({ layout: 'calm' })

test.afterEach(async ({ request }) => {
  await dropLongPlans(request)
})

const OLD_OPEN_KEY = (taskId: string) => `seti.agent.todos-open.${taskId}`

test('a 150-step plan is one strip over the message box whose bar, count and step never overlap', async ({ page }) => {
  const { taskId } = await seedLongPlan()
  await page.addInitScript((key) => {
    localStorage.setItem(key, '1')
  }, OLD_OPEN_KEY(taskId))
  await page.goto(`/#agents/${taskId}`)
  await expect(planStrip(page).getByTestId('plan-step')).toHaveText(
    `${String(LONG_PLAN.done + 1)} of ${String(LONG_PLAN.steps)}`,
  )
  await expect(planList(page)).toHaveCount(0)
  await expect(page.getByTestId('todo-row')).toHaveCount(0)
  await expectStripApart(page)
  const [strip, box] = await Promise.all([planStrip(page).boundingBox(), messageBox(page).boundingBox()])
  expect((strip?.y ?? 0) + (strip?.height ?? 0)).toBeLessThanOrEqual((box?.y ?? 0) + 0.5)
  expect(strip?.height ?? 0).toBeLessThanOrEqual(44)
  await expectUncovered(chatCard(page))

  await page.setViewportSize({ width: 1280, height: 800 })
  await expectStripApart(page)
})

test('the plan opens only from its strip, scrolls in its own box, and closes with Esc and outside clicks', async ({
  page,
}) => {
  const { taskId } = await seedLongPlan()
  await page.goto(`/#agents/${taskId}`)
  const strip = planStrip(page).getByRole('button')
  await strip.click()
  const list = planList(page)
  await expect(list).toBeVisible()
  await expect(list.getByTestId('todo-row')).toHaveCount(LONG_PLAN.steps)
  const box = await list.boundingBox()
  expect(box?.height ?? 0).toBeLessThanOrEqual(321)
  expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)

  await strip.click()
  await expect(list).toBeVisible()
  await page.mouse.click(5, 450)
  await expect(list).toHaveCount(0)

  await strip.click()
  await expect(list).toBeVisible()
  await strip.click()
  await expect(list).toHaveCount(0)

  await strip.click()
  await page.reload()
  await expect(planStrip(page)).toBeVisible()
  await expect(list).toHaveCount(0)
})

test('the agent header carries no fill of the agent colour', async ({ page }) => {
  const { taskId } = await seedLongPlan()
  await page.goto(`/#agents/${taskId}`)
  const header = page.getByRole('main').locator('[data-agent-color] > div').first()
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

test('a request has one frame in the chat column and in the right panel', async ({ page }) => {
  const { taskId } = await seedLongPlan()
  await page.goto(`/#agents/${taskId}`)
  await expect(chatCard(page)).toBeVisible()
  expect(await framesBetween(chatCard(page).locator('> *').first(), page.getByRole('main'))).toBe(1)

  await page.getByRole('button', { name: /^Answer \d+ requests?$/ }).click()
  const panelCard = agentPanel(page).locator('[data-request-card]').first()
  await expect(panelCard).toBeVisible()
  expect(await framesBetween(panelCard.locator('> *').first(), agentPanel(page))).toBe(1)
})

test.describe('with the Calm layout off', () => {
  test.use({ layout: 'classic' })

  test('the plan keeps its classic strip and the list it remembers open', async ({ page }) => {
    const { taskId } = await seedLongPlan()
    await page.addInitScript((key) => {
      localStorage.setItem(key, '1')
    }, OLD_OPEN_KEY(taskId))
    await page.goto(`/#agents/${taskId}`)
    await expect(page.getByTestId('todo-counts')).toHaveText(
      `${String(LONG_PLAN.done)}/${String(LONG_PLAN.steps)} done`,
    )
    await expect(page.getByTestId('todo-row')).toHaveCount(LONG_PLAN.steps)
  })
})
