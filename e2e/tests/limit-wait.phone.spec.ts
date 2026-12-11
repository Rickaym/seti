import type { Task } from '@seti/shared'
import { startCalm } from './support/calm-layout.js'
import { apiData, expect, test } from './support/fixtures.js'
import { limitedAgent, limitLine, limitNotice } from './support/limit-wait.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a waiting agent on a phone says when it continues and offers both actions as touch targets', async ({
  page,
  request,
}) => {
  const task = await limitedAgent(request, 'Phone limit')
  await page.goto(`/#agents/${task.id}`)

  const notice = limitNotice(page)
  await expect(notice).toContainText(limitLine(task))
  const go = notice.getByRole('button', { name: 'Continue now' })
  const stop = notice.getByRole('button', { name: 'Stop waiting' })
  await expectTouchTarget(go, 'Continue now is a touch target')
  await expectTouchTarget(stop, 'Stop waiting is a touch target')
  await expectFitsPhone(page, 'the limit wait notice')

  await stop.tap()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('stopped')
  await expect(notice).toHaveCount(0)
})

test('in Calm the phone agent list says when a waiting agent continues', async ({ page, request }) => {
  await startCalm(page)
  const task = await limitedAgent(request, 'Phone row')
  await page.goto('/#agents')
  const row = page.getByRole('main').locator(`[data-task-id="${task.id}"]`)
  await expect(row.getByTestId('status-line')).toHaveText(limitLine(task))
  await expectFitsPhone(page, 'a waiting agent in the list')
})

test('Continue now on a phone sends the waiting agent its message again', async ({ page, request }) => {
  const task = await limitedAgent(request, 'Phone continue')
  await page.goto(`/#agents/${task.id}`)
  await limitNotice(page).getByRole('button', { name: 'Continue now' }).tap()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('idle')
  await expect(limitNotice(page)).toHaveCount(0)
})
