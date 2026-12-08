import type { Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { openAgentSettings } from './support/agent-settings.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('on a phone Proxy for an unsandboxed agent fits beside Docker and turns on with a tap', async ({
  page,
  request,
}) => {
  const id = await seedIdleAgent(unique('E2E phone host proxy'))
  expect((await request.patch(`/api/tasks/${id}`, { data: { sandbox: false } })).ok()).toBe(true)
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Access')
  const edit = page.getByRole('button', { name: 'Edit access' })
  await edit.scrollIntoViewIfNeeded()
  await edit.tap()
  const access = page.getByRole('dialog', { name: /^Access of / })
  const proxy = access.getByRole('region', { name: 'Proxy' })
  await proxy.scrollIntoViewIfNeeded()
  await expect(proxy).toBeInViewport()
  await expect(access.getByRole('region', { name: 'Docker' })).toContainText('Outside the sandbox: as you')
  await expectFitsPhone(page, 'access dialog with the Proxy switch')
  await page.screenshot({ path: test.info().outputPath('host-proxy-phone.png') })

  const toggle = proxy.getByRole('switch', { name: 'Proxy' })
  await toggle.tap()
  await expect(toggle).toBeChecked()
  await expect(proxy).toContainText('Not enforced: it can go around it')
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).unsandboxed_proxy).toBe(true)
  await page.screenshot({ path: test.info().outputPath('host-proxy-on-phone.png') })
})
