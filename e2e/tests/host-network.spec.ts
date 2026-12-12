import type { Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { openAgentSettings } from './support/agent-settings.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'

test('Host network starts off, asks why before it goes on, shows in reach and turns off', async ({ page, request }) => {
  const id = await seedIdleAgent(unique('E2E host network'))
  await page.goto(`/#agents/${id}`)
  const settings = await openAgentSettings(page, 'Access')
  const toggle = settings.getByRole('switch', { name: 'Host network' })
  await expect(toggle).not.toBeChecked()
  await expect(settings.getByRole('switch', { name: 'Sandbox' })).toBeChecked()

  await toggle.click()
  const ask = page.getByRole('dialog', { name: 'Turn on Host network' })
  await expect(ask).toContainText('Its home, keys, Seti and other agents stay hidden')
  const turnOn = ask.getByRole('button', { name: 'Turn on' })
  await expect(turnOn).toBeDisabled()
  await ask.getByRole('button', { name: 'Other' }).click()
  const note = ask.getByRole('textbox', { name: /^Why, in 10 to 200 characters/ })
  await note.fill('too short')
  await expect(turnOn).toBeDisabled()
  await ask.getByRole('button', { name: 'SIP or UDP' }).click()
  await expect(ask.getByRole('button', { name: 'SIP or UDP' })).toHaveAttribute('aria-pressed', 'true')
  await expect(note).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('host-network-ask-desktop.png') })
  await turnOn.click()
  await expect(ask).toBeHidden()
  await expect(toasts(page).filter({ hasText: 'Applies from the next turn' })).toBeVisible()
  await expect(toggle).toBeChecked()
  await expect
    .poll(async () => {
      const task = await apiData<Task>(request, `/tasks/${id}`)
      return [task.host_network, task.open_reason]
    })
    .toEqual([true, 'non_http'])

  await settings.getByRole('button', { name: 'Edit access' }).click()
  const access = page.getByRole('dialog', { name: /^Access of / })
  await expect(access.getByRole('region', { name: 'Docker' })).toContainText('Off while Host network is on')
  const reach = access.getByRole('region', { name: 'Reach' })
  await expect(reach.getByRole('button', { name: /^Network, .*3 this machine's/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('host-network-reach-desktop.png') })
  await page.keyboard.press('Escape')
  await expect(access).toBeHidden()
  await expect(page.getByRole('main').getByText('Host network on from the next turn: SIP or UDP')).toBeVisible()

  const again = (await openAgentSettings(page, 'Access')).getByRole('switch', { name: 'Host network' })
  await expect(again).toBeChecked()
  await again.click()
  await expect(again).not.toBeChecked()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).host_network).toBe(false)
})

test('Host network is no control for an agent outside the sandbox', async ({ page, request }) => {
  const id = await seedIdleAgent(unique('E2E host network outside'))
  expect((await request.patch(`/api/tasks/${id}`, { data: { sandbox: false } })).ok()).toBe(true)
  await page.goto(`/#agents/${id}`)
  const settings = await openAgentSettings(page, 'Access')
  await expect(settings.getByRole('switch', { name: 'Sandbox' })).not.toBeChecked()
  await expect(settings.getByRole('switch', { name: 'Host network' })).toHaveCount(0)
})
