import { NEEDS_YOU_STATUSES, type Task } from '@seti/shared'
import { startCalm } from './support/calm-layout.js'
import { DISK_LINE, diskNotice, diskWaitingAgent, floorRegion, setFloor } from './support/disk-wait.js'
import { apiData, expect, test } from './support/fixtures.js'
import { healthButton, healthSheet } from './support/frame.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await setFloor(request, false)
})

test('a message under the disk floor waits quietly with the free space, and goes once there is room', async ({
  page,
  request,
}) => {
  const task = await diskWaitingAgent(request, 'Disk wait', 'Carry on after the disk')
  expect(NEEDS_YOU_STATUSES).not.toContain(task.status)
  expect(task.disk_wait).toMatchObject({ messages: 1 })
  await page.goto(`/#agents/${task.id}`)

  const notice = diskNotice(page)
  await expect(notice).toContainText(DISK_LINE)
  await expect(notice).toContainText('Seti holds your message and sends it once free space is back over the floor.')
  await expect(page.getByRole('main').getByText(DISK_LINE, { exact: true }).first()).toBeVisible()
  await healthButton(page).click()
  await expect(healthSheet(page).getByRole('button', { name: 'New work waits for disk space' })).toBeVisible()
  await page.keyboard.press('Escape')

  await setFloor(request, false)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('idle')
  await expect(notice).toHaveCount(0)
  await expect(page.getByRole('main').getByText('Carry on after the disk', { exact: true })).toBeVisible()
})

test('in the Calm layout a disk-waiting agent carries the quiet glyph and reason line, and Stop waiting stops it', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const task = await diskWaitingAgent(request, 'Disk calm', 'Later')
  await page.goto(`/#agents/${task.id}`)

  const notice = diskNotice(page)
  await expect(notice.locator('[data-glyph="waiting"]')).toBeVisible()
  const row = page.getByRole('complementary', { name: 'Sidebar' }).locator(`[data-task-id="${task.id}"]`)
  await expect(row.getByTestId('status-line')).toHaveText(DISK_LINE)
  await expect(page.getByTestId('agent-header').locator('[data-status-mark="waiting"]')).toContainText(
    'Waits for disk space',
  )

  const stop = notice.getByRole('button', { name: 'Stop waiting' })
  await stop.hover()
  await expect(page.getByRole('tooltip')).toContainText('Seti will not continue it')
  await stop.click()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('stopped')
  await expect(notice).toHaveCount(0)
  expect((await apiData<Task>(request, `/tasks/${task.id}`)).disk_wait).toBeNull()
})

test('Storage shows the floor, how far the disk is from it, the waiting agents and the reserve', async ({
  page,
  request,
}) => {
  await page.goto('/#settings/storage')
  const floor = floorRegion(page)
  await expect(floor).toContainText('Floor: 400 GB free, 375 GB above the 25 GB floor')
  await expect(floor).toContainText('Database reserve: None: A development or test run keeps no reserve')

  const task = await diskWaitingAgent(request, 'Disk storage', 'Wait')
  await page.reload()
  await expect(floor).toContainText('New work waits: 8.0 GB free, under the 25 GB floor')
  await expect(floor).toContainText('work starts again over 30.0 GB')
  await expect(floor).toContainText(`Waiting for disk space: ${task.title}.`)
  await expect(floor).toHaveAttribute('data-under', '')
})
