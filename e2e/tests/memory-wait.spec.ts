import { NEEDS_YOU_STATUSES, type Task } from '@seti/shared'
import { startCalm } from './support/calm-layout.js'
import { apiData, expect, test } from './support/fixtures.js'
import { healthButton, healthSheet } from './support/frame.js'
import { MEMORY_LINE, memoryNotice, memoryWaitingAgent, setMemoryFloor } from './support/memory-wait.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await setMemoryFloor(request, false)
})

test('a message under the memory floor waits quietly with the free memory, and starts once memory is back', async ({
  page,
  request,
}) => {
  const task = await memoryWaitingAgent(request, 'Memory wait', 'Carry on after memory')
  expect(NEEDS_YOU_STATUSES).not.toContain(task.status)
  expect(task.disk_wait).toMatchObject({ resource: 'memory', messages: 1 })
  await page.goto(`/#agents/${task.id}`)

  const notice = memoryNotice(page)
  await expect(notice).toContainText(MEMORY_LINE)
  await expect(notice).toContainText('Seti holds your message and sends it once memory is back over what a turn needs.')
  await expect(page.getByRole('main').getByText(MEMORY_LINE, { exact: true }).first()).toBeVisible()
  await healthButton(page).click()
  const item = healthSheet(page).getByRole('button', { name: 'New turns wait for memory' })
  await expect(item).toContainText('1 agent waits for memory')
  await page.keyboard.press('Escape')

  await setMemoryFloor(request, false)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('idle')
  await expect(notice).toHaveCount(0)
  await expect(page.getByRole('main').getByText('Carry on after memory', { exact: true })).toBeVisible()
})

test('in the Calm layout a memory-waiting agent carries the reason line, and Stop waiting stops it', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const task = await memoryWaitingAgent(request, 'Memory calm', 'Later')
  await page.goto(`/#agents/${task.id}`)

  const notice = memoryNotice(page)
  await expect(notice.locator('[data-glyph="waiting"]')).toBeVisible()
  const row = page.getByRole('complementary', { name: 'Sidebar' }).locator(`[data-task-id="${task.id}"]`)
  await expect(row.getByTestId('status-line')).toHaveText(MEMORY_LINE)
  await expect(page.getByTestId('agent-header').locator('[data-status-mark="waiting"]')).toContainText(
    'Waits for memory',
  )

  await notice.getByRole('button', { name: 'Stop waiting' }).click()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('stopped')
  await expect(notice).toHaveCount(0)
  expect((await apiData<Task>(request, `/tasks/${task.id}`)).disk_wait).toBeNull()
})
