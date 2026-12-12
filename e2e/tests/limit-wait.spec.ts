import { NEEDS_YOU_STATUSES, type Task } from '@seti/shared'
import { startCalm } from './support/calm-layout.js'
import { PLAN_LIMIT_TEXT } from './support/fake-plan-limit.js'
import { apiData, expect, test } from './support/fixtures.js'
import { limitedAgent, limitLine, limitNotice } from './support/limit-wait.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('an agent a plan limit stopped waits quietly with its reset time, and Continue now sends its message again', async ({
  page,
  request,
}) => {
  const task = await limitedAgent(request, 'Limit continue')
  expect(NEEDS_YOU_STATUSES).not.toContain(task.status)
  await page.goto(`/#agents/${task.id}`)

  const notice = limitNotice(page)
  await expect(notice).toContainText(limitLine(task))
  await expect(notice).toContainText(PLAN_LIMIT_TEXT)
  await expect(page.getByRole('main').getByRole('region', { name: 'Turn failed' })).toHaveCount(0)
  await expect(page.getByTestId('agent-header').locator('[data-status-mark="waiting"]')).toContainText(
    'Waiting for limit',
  )

  const go = notice.getByRole('button', { name: 'Continue now' })
  await go.hover()
  await expect(page.getByRole('tooltip')).toContainText('Send its last message again now')
  await go.click()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('idle')
  await expect(notice).toHaveCount(0)
  await expect(page.getByRole('main').getByText('Done.', { exact: true })).toBeVisible()
})

test('in the Calm layout a waiting agent carries the quiet glyph, and Stop waiting leaves it stopped', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const task = await limitedAgent(request, 'Limit stop')
  await page.goto(`/#agents/${task.id}`)

  const notice = limitNotice(page)
  await expect(notice).toContainText(limitLine(task))
  await expect(notice.locator('[data-glyph="waiting"]')).toBeVisible()
  const row = page.getByRole('complementary', { name: 'Sidebar' }).locator(`[data-task-id="${task.id}"]`)
  await expect(row.getByTestId('status-line')).toHaveText(limitLine(task))
  await expect(page.getByTestId('agent-header').locator('[data-status-mark="waiting"]')).toContainText(
    'Waiting for limit',
  )

  const stop = notice.getByRole('button', { name: 'Stop waiting' })
  await stop.hover()
  await expect(page.getByRole('tooltip')).toContainText('Seti will not continue it')
  await stop.click()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('stopped')
  await expect(notice).toHaveCount(0)
  expect((await apiData<Task>(request, `/tasks/${task.id}`)).limit_wait).toBeNull()
})
