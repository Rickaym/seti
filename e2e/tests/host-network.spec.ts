import { CLOUD_IDENTITY_ASK, type Task } from '@seti/shared'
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
  await expect(ask).toContainText("this machine's cloud identity")
  await expect(ask).toContainText('It cannot bind a chosen TCP port on this machine')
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
  await expect(reach.getByRole('button', { name: /^Network, .*4 this machine's/ })).toBeVisible()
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

test.describe('on a machine with a cloud identity', () => {
  test.use({ allowedHttpStatuses: [428] })

  test('Host network asks a second time where this machine has a cloud identity', async ({ page, request }) => {
    const id = await seedIdleAgent(unique('E2E host network cloud'))
    const sent: unknown[] = []
    await page.route(`**/api/tasks/${id}`, async (route) => {
      if (route.request().method() !== 'PATCH') {
        await route.fallback()
        return
      }
      const body = route.request().postDataJSON() as Record<string, unknown>
      sent.push(body)
      if (body.cloud_identity_ok === undefined) {
        await route.fulfill({ status: 428, json: { error: { detail: CLOUD_IDENTITY_ASK } } })
        return
      }
      await route.fallback()
    })
    await page.goto(`/#agents/${id}`)
    const settings = await openAgentSettings(page, 'Access')
    await settings.getByRole('switch', { name: 'Host network' }).click()
    const ask = page.getByRole('dialog', { name: 'Turn on Host network' })
    await ask.getByRole('button', { name: 'Service here' }).click()
    await ask.getByRole('button', { name: 'Turn on' }).click()
    const cloud = page.getByRole('dialog', { name: "This machine's cloud identity" })
    await expect(cloud).toContainText('including every AWS role Seti assumes with it')
    await page.screenshot({ path: test.info().outputPath('host-network-cloud-desktop.png') })
    await cloud.getByRole('button', { name: 'Turn on' }).click()
    await expect(cloud).toBeHidden()
    expect(sent).toEqual([
      { host_network: true, open_reason: 'host_service' },
      { host_network: true, open_reason: 'host_service', cloud_identity_ok: true },
    ])
    await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).host_network).toBe(true)
  })
})
