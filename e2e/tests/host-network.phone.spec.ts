import type { Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { openAgentSettings } from './support/agent-settings.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('on a phone Host network turns on from a sheet that asks why, with a note for Other', async ({
  page,
  request,
}) => {
  const id = await seedIdleAgent(unique('E2E phone host network'))
  await page.goto(`/#agents/${id}`)
  const settings = await openAgentSettings(page, 'Access')
  const toggle = settings.getByRole('switch', { name: 'Host network' })
  await toggle.scrollIntoViewIfNeeded()
  await expect(toggle).toBeInViewport()
  await expect(toggle).not.toBeChecked()
  await expectFitsPhone(page, 'agent settings with the Host network switch')

  await toggle.tap()
  const ask = page.getByRole('dialog', { name: 'Turn on Host network' })
  await expect(ask).toBeVisible()
  for (const name of ['SIP or UDP', 'Service here', 'Other']) {
    await expectTouchTarget(ask.getByRole('button', { name }), name)
  }
  await ask.getByRole('button', { name: 'Other' }).tap()
  const note = ask.getByRole('textbox', { name: /^Why, in 10 to 200 characters/ })
  await note.fill('reaches the lab PBX over SIP trunks')
  await expectFitsPhone(page, 'Host network sheet')
  await page.screenshot({ path: test.info().outputPath('host-network-ask-phone.png') })
  const turnOn = ask.getByRole('button', { name: 'Turn on' })
  await expectTouchTarget(turnOn, 'Turn on')
  await turnOn.tap()
  await expect(ask).toBeHidden()
  await expect(toasts(page).filter({ hasText: 'Applies from the next turn' })).toBeVisible()
  await expect(toggle).toBeChecked()
  await expect
    .poll(async () => {
      const task = await apiData<Task>(request, `/tasks/${id}`)
      return [task.host_network, task.open_reason, task.open_note]
    })
    .toEqual([true, 'other', 'reaches the lab PBX over SIP trunks'])
  await page.screenshot({ path: test.info().outputPath('host-network-on-phone.png') })
})
