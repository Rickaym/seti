import type { Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { openAgentSettings } from './support/agent-settings.js'
import { apiData, expect, test, unique } from './support/fixtures.js'

test("Seti's proxy shows only outside the sandbox, says it is not enforced and turns on for the agent", async ({
  page,
  request,
}) => {
  const id = await seedIdleAgent(unique('E2E host proxy'))
  await page.goto(`/#agents/${id}`)
  let details = await openAgentSettings(page, 'Access')
  let access = details.getByRole('tabpanel', { name: 'Access' })
  await expect(access.getByRole('switch', { name: 'Sandbox' })).toBeChecked()
  await expect(access.locator('dt').filter({ hasText: /^Proxy$/ })).toHaveCount(0)

  await access.getByRole('switch', { name: 'Sandbox' }).click()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).sandbox).toBe(false)
  await page.keyboard.press('Escape')
  details = await openAgentSettings(page, 'Access')
  access = details.getByRole('tabpanel', { name: 'Access' })
  await expect(access.locator('dt')).toHaveText(['Credentials', 'Services', 'Isolation', 'Proxy', 'Bypass', 'Rules'])
  const proxy = access.getByRole('switch', { name: "Seti's proxy" })
  await expect(proxy).not.toBeChecked()
  await expect(access.getByTestId('host-proxy-note')).toHaveText(
    'Not enforced outside the sandbox: the agent can still go around it.',
  )

  await proxy.click()
  await expect(proxy).toBeChecked()
  await page.screenshot({ path: test.info().outputPath('host-proxy-desktop.png') })
  await expect(proxy).toBeChecked()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).unsandboxed_proxy).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('main').getByText(/Seti's proxy on from the next turn/)).toBeVisible()
})
