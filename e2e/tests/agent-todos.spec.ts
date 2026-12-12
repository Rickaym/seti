import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { moreRows, pickMore } from './support/calm-header.js'
import { headerPlan, planList } from './support/calm-plan.js'
import { paths } from './support/env.js'
import { planPrompt, releaseStep } from './support/fake-steps.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectHint } from './support/hint.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { SEEDS, seedTask } from './support/subtasks.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const count = (page: Page) => headerPlan(page).getByTestId('plan-count')
const rows = (page: Page) => planList(page).getByTestId('todo-row')
const labels = async (locator: Locator) => locator.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
const lights = (page: Page) => rows(page).getByRole('img')

test("the header plan follows the agent's own list live, with its status lights", async ({ page, request }) => {
  const gate = fs.mkdtempSync(path.join(paths.root, 'todo-gate-'))
  const response = await request.post('/api/tasks', {
    data: { title: unique('Todos'), prompt: planPrompt(gate), sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await page.goto(`/#agents/${id}`)

  await expect(headerPlan(page)).toHaveAccessibleName('0 of 3 steps done')
  await expect(count(page)).toHaveText('0/3')
  await expectHint(page, headerPlan(page), 'Now: Reading the code')
  await expect(planList(page)).toHaveCount(0)
  await headerPlan(page).click()
  await expect(planList(page).getByTestId('plan-lead')).toHaveText('Now: Reading the code')
  await expect(rows(page)).toHaveText(['Reading the code', 'Fix the bug', 'Run the tests'])
  await expect.poll(async () => labels(lights(page))).toEqual(['in progress', 'pending', 'pending'])

  releaseStep(gate, 0)
  await expect(count(page)).toHaveText('1/3')
  await expect(planList(page).getByTestId('plan-lead')).toHaveText('Now: Fixing the bug')
  await expect.poll(async () => labels(lights(page))).toEqual(['in progress', 'pending', 'completed'])

  releaseStep(gate, 1)
  await expect(count(page)).toHaveText('2/3')
  await expect
    .poll(async () => labels(lights(page)))
    .toEqual(['in progress; the agent asks you', 'completed', 'completed'])

  await page.reload()
  await expect(count(page)).toHaveText('2/3')
  await headerPlan(page).click()
  await expect(rows(page)).toHaveCount(3)
})

test("an agent without todos shows no plan, and its subagents open from the header's More menu", async ({ page }) => {
  const plain = await seedTask(unique('No todos'), paths.checkout, [])
  await page.goto(`/#agents/${plain}`)
  await expect(page.getByRole('main').getByTestId('agent-header')).toBeVisible()
  await expect(headerPlan(page)).toHaveCount(0)
  expect((await moreRows(page)).filter((row) => row.startsWith('Subagents'))).toEqual([])

  const id = await seedTask(unique('Seeded todos'), paths.checkout, SEEDS.todos())
  await page.goto(`/#agents/${id}`)
  await expect(headerPlan(page)).toHaveAccessibleName('1 of 3 steps done')
  await expectHint(page, headerPlan(page), 'Now: Fixing the bug')
  await expect(page.getByRole('main').getByRole('region', { name: 'Subagents' })).toHaveCount(0)

  await pickMore(page, /^Subagents/)
  const subagents = page.getByRole('dialog', { name: 'Subagents' })
  const found = subagents.getByTestId('subagent-row')
  await expect(found).toHaveText([/^Read flaky test log/])
  await found.first().click()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}/sub/toolu_seed_todo_agent$`))
})
