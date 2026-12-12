import type { Task } from '@seti/shared'
import { startCalm } from './support/calm-layout.js'
import { apiData, expect, test } from './support/fixtures.js'
import { MEMORY_LINE, memoryNotice, memoryWaitingAgent, setMemoryFloor } from './support/memory-wait.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await setMemoryFloor(request, false)
})

test('a memory-waiting agent on a phone says how far memory is from what a turn needs and offers both actions', async ({
  page,
  request,
}) => {
  const task = await memoryWaitingAgent(request, 'Phone memory', 'After memory')
  await page.goto(`/#agents/${task.id}`)

  const notice = memoryNotice(page)
  await expect(notice).toContainText(MEMORY_LINE)
  const resources = notice.getByRole('button', { name: 'Resources' })
  const stop = notice.getByRole('button', { name: 'Stop waiting' })
  await expectTouchTarget(resources, 'Resources is a touch target')
  await expectTouchTarget(stop, 'Stop waiting is a touch target')
  await expectFitsPhone(page, 'the memory wait notice')

  await resources.tap()
  await expect(page).toHaveURL(/#settings\/resources$/)
})

test('in Calm the phone agent list carries the memory reason line, and the agent goes on once memory is back', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const task = await memoryWaitingAgent(request, 'Phone memory row', 'Go on')
  await page.goto('/#agents')
  const row = page.getByRole('main').locator(`[data-task-id="${task.id}"]`)
  await expect(row.getByTestId('status-line')).toHaveText(MEMORY_LINE)
  await expectFitsPhone(page, 'a memory-waiting agent in the list')

  await setMemoryFloor(request, false)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('idle')
})
