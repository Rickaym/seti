import type { Task } from '@seti/shared'
import { startCalm } from './support/calm-layout.js'
import { DISK_LINE, diskNotice, diskWaitingAgent, floorRegion, setFloor } from './support/disk-wait.js'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await setFloor(request, false)
})

test('a disk-waiting agent on a phone says how far the disk is from the floor and offers both actions', async ({
  page,
  request,
}) => {
  const task = await diskWaitingAgent(request, 'Phone disk', 'After space')
  await page.goto(`/#agents/${task.id}`)

  const notice = diskNotice(page)
  await expect(notice).toContainText(DISK_LINE)
  const storage = notice.getByRole('button', { name: 'Storage' })
  const stop = notice.getByRole('button', { name: 'Stop waiting' })
  await expectTouchTarget(storage, 'Storage is a touch target')
  await expectTouchTarget(stop, 'Stop waiting is a touch target')
  await expectFitsPhone(page, 'the disk wait notice')

  await storage.tap()
  await expect(page).toHaveURL(/#settings\/storage$/)
  await expect(floorRegion(page)).toContainText('New work waits: 8.0 GB free, under the 25 GB floor')
  await expectFitsPhone(page, 'the Storage page under the floor')
})

test('in Calm the phone agent list carries the disk reason line, and the agent goes on once there is room', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const task = await diskWaitingAgent(request, 'Phone disk row', 'Go on')
  await page.goto('/#agents')
  const row = page.getByRole('main').locator(`[data-task-id="${task.id}"]`)
  await expect(row.getByTestId('status-line')).toHaveText(DISK_LINE)
  await expectFitsPhone(page, 'a disk-waiting agent in the list')

  await setFloor(request, false)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('idle')
})
