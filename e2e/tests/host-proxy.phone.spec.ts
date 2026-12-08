import type { Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { openAgentSettings } from './support/agent-settings.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test("on a phone Seti's proxy for an unsandboxed agent fits and turns on with a tap", async ({ page, request }) => {
  const id = await seedIdleAgent(unique('E2E phone host proxy'))
  expect((await request.patch(`/api/tasks/${id}`, { data: { sandbox: false } })).ok()).toBe(true)
  await page.goto(`/#agents/${id}`)
  const details = await openAgentSettings(page, 'Access')
  const access = details.getByRole('tabpanel', { name: 'Access' })
  const proxy = access.getByRole('switch', { name: "Seti's proxy" })
  await expect(access.getByTestId('host-proxy-note')).toBeVisible()
  await expectFitsPhone(page, "Seti's proxy row")
  await page.screenshot({ path: test.info().outputPath('host-proxy-phone.png') })

  await proxy.tap()
  await expect(proxy).toBeChecked()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).unsandboxed_proxy).toBe(true)
})
