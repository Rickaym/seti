import { messageBox } from './support/calm-chat.js'
import { agentPanel } from './support/calm-panel.js'
import {
  agentHeader,
  chatCard,
  dropLongPlans,
  expectHeaderApart,
  expectUncovered,
  framesBetween,
  headerPlan,
  LONG_COUNT,
  LONG_LEAD,
  LONG_PLAN,
  oldPlanStrip,
  planList,
  seedLongPlan,
} from './support/calm-plan.js'
import { expect, test } from './support/fixtures.js'
import { linkPrs, mockStatuses, prUrl, RED } from './support/pr-ci.js'

test.use({ layout: 'calm' })

test.afterEach(async () => {
  await dropLongPlans()
})

const SHORT_COUNT = `${String(LONG_PLAN.done)}/${String(LONG_PLAN.steps)}`

const OLD_OPEN_KEY = (taskId: string) => `seti.agent.todos-open.${taskId}`

test("a plan's progress sits after the state in the header, and nothing stands over the message box", async ({
  page,
}) => {
  const { taskId } = await seedLongPlan()
  await page.addInitScript((key) => {
    localStorage.setItem(key, '1')
  }, OLD_OPEN_KEY(taskId))
  await page.goto(`/#agents/${taskId}`)
  await expect(headerPlan(page).getByTestId('plan-count')).toHaveText(SHORT_COUNT)
  await expect(headerPlan(page)).toHaveAccessibleName(`${LONG_COUNT} steps done`)
  await expect(headerPlan(page).getByTestId('plan-progress')).toHaveCount(0)
  const [mark, item] = await Promise.all([
    agentHeader(page).locator('[data-status-mark]').boundingBox(),
    headerPlan(page).boundingBox(),
  ])
  expect(item?.x ?? 0).toBeGreaterThan((mark?.x ?? 0) + (mark?.width ?? 0))
  await expect(oldPlanStrip(page)).toHaveCount(0)
  await expect(page.getByRole('main').getByTestId('todo-strip')).toHaveCount(0)
  await expect(planList(page)).toHaveCount(0)
  await expect(page.getByTestId('todo-row')).toHaveCount(0)
  await expectUncovered(chatCard(page))
  await expect(messageBox(page)).toBeVisible()
  await expectHeaderApart(page)
})

test('the step under way shows in the tooltip and opens the plan under the header item', async ({ page }) => {
  const { taskId } = await seedLongPlan()
  await page.goto(`/#agents/${taskId}`)
  const item = headerPlan(page)
  await item.hover()
  await expect(page.getByRole('tooltip')).toHaveText(`Now: ${LONG_LEAD}`)
  await item.click()
  const list = planList(page)
  await expect(list).toBeVisible()
  await expect(list.getByTestId('plan-lead')).toHaveText(`Now: ${LONG_LEAD}`)
  await expect(list.getByTestId('todo-row')).toHaveCount(LONG_PLAN.steps)
  const [box, anchor] = await Promise.all([list.boundingBox(), item.boundingBox()])
  expect(box?.y ?? 0).toBeGreaterThanOrEqual((anchor?.y ?? 0) + (anchor?.height ?? 0) - 0.5)
  expect(box?.height ?? 0).toBeLessThanOrEqual(321)
  expect(await list.getByTestId('plan-list').evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)

  await item.click()
  await expect(list).toBeVisible()
  await page.mouse.click(5, 450)
  await expect(list).toHaveCount(0)

  await item.click()
  await expect(list).toBeVisible()
  await item.click()
  await expect(list).toHaveCount(0)

  await item.click()
  await page.reload()
  await expect(headerPlan(page)).toBeVisible()
  await expect(list).toHaveCount(0)
})

test('a narrow header keeps the plan count beside the name, and nothing overlaps', async ({ page }) => {
  const long = `Move every module onto the shared retry helper ${'and rerun its tests '.repeat(6)}`.trim()
  const { taskId } = await seedLongPlan(long)
  await linkPrs(taskId, [prUrl(RED, 5)])
  await mockStatuses(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`/#agents/${taskId}`)
  await agentHeader(page).getByRole('button', { name: 'Files', exact: true }).click()
  await expect(agentPanel(page)).toBeVisible()
  await expect(agentHeader(page).locator('[data-pr-chip]')).toBeVisible()
  await expect(headerPlan(page).getByTestId('plan-count')).toHaveText(SHORT_COUNT)
  await expect(agentHeader(page).getByRole('button', { name: 'Files', exact: true })).toHaveCount(0)
  await expectHeaderApart(page)
  const title = await agentHeader(page).getByRole('heading').boundingBox()
  expect(title?.width ?? 0).toBeGreaterThan(80)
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
    await expect(page.getByTestId('header-plan')).toHaveCount(0)
  })
})
