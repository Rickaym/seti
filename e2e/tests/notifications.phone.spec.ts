import { DEFAULT_TIERS } from '@seti/shared'
import { setFinished } from './support/attention.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { settingsPageButton } from './support/frame.js'
import { startAgent } from './support/grid.js'
import { homeScreenApp } from './support/ios.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { mockPushManager, PUSH_ENV, startPushService, type PushService } from './support/push.js'

test.use({ serverEnv: { ...FAKE_CLAUDE_ENV, ...PUSH_ENV }, failureToasts: true })

let service: PushService

test.beforeEach(async ({ page }) => {
  service = await startPushService()
  await mockPushManager(page, service)
  await homeScreenApp(page)
})

test.afterEach(async ({ request }) => {
  await request.put('/api/notifications/settings', { data: { ...DEFAULT_TIERS, finished: 'silent' } })
  const { devices } = await apiData<{ devices: { device_id: string }[] }>(request, '/notifications')
  for (const device of devices) {
    await request.delete(`/api/notifications/devices/${device.device_id}`)
  }
  await service.close()
})

test('the phone turns on push, sends a test and changes where a tier goes', async ({ page }) => {
  await page.goto('/#settings')
  const main = page.getByRole('main')
  await settingsPageButton(page, 'Notifications').click()
  await expect(main.getByRole('heading', { name: 'Notifications', level: 2 })).toBeVisible()
  await expectFitsPhone(page, 'notifications settings')

  const push = main.getByRole('switch', { name: 'Push', exact: true })
  await push.scrollIntoViewIfNeeded()
  await push.click()
  await expect(push).toHaveAttribute('aria-checked', 'true')
  await expect(main.getByRole('region', { name: 'Push devices' })).toContainText('(this device)')
  await main.getByRole('button', { name: 'Test request', exact: true }).click()
  await expect(toasts(page).filter({ hasText: 'Test sent' })).toBeVisible()
  await expect.poll(() => service.pushes.length).toBe(1)

  const digest = main.getByRole('combobox', { name: 'Digest tier' })
  await digest.scrollIntoViewIfNeeded()
  await digest.tap()
  await page.getByRole('option', { name: 'Toast' }).tap()
  await expect(digest).toHaveText('Toast')
  await expectFitsPhone(page, 'notifications settings with a device')
  await main.getByRole('region', { name: 'Tiers' }).screenshot({ path: test.info().outputPath('tiers.png') })
})

test('a phone without push is asked first and shows why its last push failed', async ({ page }) => {
  await page.goto('/#settings/notifications')
  const main = page.getByRole('main')
  const prompt = main.getByRole('region', { name: 'This device' })
  await expect(prompt).toBeVisible()
  await expectFitsPhone(page, 'notifications settings asking for push')
  await prompt.screenshot({ path: test.info().outputPath('push-prompt-phone.png') })
  await prompt.getByRole('switch', { name: 'Push', exact: true }).tap()
  await expect(prompt).toContainText('Subscription active')

  service.status = 500
  const devices = main.getByRole('region', { name: 'Push devices' })
  const send = devices.getByRole('button', { name: /^Test / })
  await send.scrollIntoViewIfNeeded()
  await send.tap()
  await expect(devices.getByTestId('push-device-error')).toContainText('The push service had a problem (500)')
  await expectFitsPhone(page, 'push devices with a failure')
  await devices.screenshot({ path: test.info().outputPath('push-devices-phone.png') })
})

test('an agent that finishes off screen raises no notice on a phone; the agent list shows it', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000)
  await page.goto('/#context')
  await expect(page.getByRole('main')).toBeVisible()
  const title = unique('Phone finished')
  const id = await startAgent(request, title)
  await page.goto('/#agents')
  await expect(page.getByRole('main').locator(`[data-task-id="${id}"]`).first()).toContainText(title)
  await expect(toasts(page).filter({ hasText: title })).toHaveCount(0)
  await expect(page.locator('[data-notice-bar]')).toBeHidden()
})

test('a phone shows a completion line after opting into Notify', async ({ page, request }) => {
  await setFinished(request, 'notify')
  await page.goto('/#settings/notifications')
  await expect(page.getByRole('combobox', { name: 'Finished', exact: true })).toContainText('Notify')
  await page.goto('/#context')
  await expect(page.getByRole('main')).toBeVisible()
  await startAgent(request, unique('Phone opt in'))
  await expect(page.locator('[data-notice-line]')).toBeVisible()
})

test('Android app permission and browser push permission are independent', async ({ page }) => {
  await page.goto('/?app=call&app-notify=off#settings/notifications')
  const device = page.getByRole('main').getByRole('region', { name: 'This device' })
  const toggle = device.getByRole('switch', { name: 'Push', exact: true })
  await expect(device).toContainText('Android blocked')
  await expect(device).toContainText('Browser permission pending')
  await expect(toggle).toBeDisabled()
  await page.goto('/?app=call&app-notify=on#settings/notifications')
  await expect(device).toContainText('Android allowed')
  await expect(toggle).toBeEnabled()
  await toggle.tap()
  await expect(device).toContainText('Browser granted')
  await expect(device).toContainText('Subscription active')
})
