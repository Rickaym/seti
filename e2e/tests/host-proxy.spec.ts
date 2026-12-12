import type { Page } from '@playwright/test'
import type { Task } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { openAgentSettings } from './support/agent-settings.js'
import { apiData, expect, test, unique } from './support/fixtures.js'

async function openAccess(page: Page, id: string) {
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Access')
  await page.getByRole('button', { name: 'Edit access' }).click()
  return page.getByRole('dialog', { name: /^Access of / })
}

test('Proxy sits beside Docker, applies only outside the sandbox, says it is not enforced and turns on', async ({
  page,
  request,
}) => {
  const id = await seedIdleAgent(unique('E2E host proxy'))
  let access = await openAccess(page, id)
  let proxy = access.getByRole('region', { name: 'Proxy' })
  await expect(proxy).toContainText('In the sandbox: always on')
  await expect(proxy.getByRole('switch')).toHaveCount(0)
  await expect(access.getByRole('region', { name: 'Docker' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('host-proxy-sandboxed-desktop.png') })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  expect((await request.patch(`/api/tasks/${id}`, { data: { sandbox: false } })).ok()).toBe(true)
  access = await openAccess(page, id)
  proxy = access.getByRole('region', { name: 'Proxy' })
  await expect(access.getByRole('region', { name: 'Docker' })).toContainText('Outside the sandbox: as you')
  await expect(access.getByRole('region', { name: 'Docker' }).getByRole('switch')).toHaveCount(0)
  const toggle = proxy.getByRole('switch', { name: 'Proxy' })
  await expect(toggle).not.toBeChecked()
  await expect(proxy).toContainText('Direct network and your logins')

  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(proxy).toContainText('Not enforced: it can go around it')
  const reach = access.getByRole('region', { name: 'Reach' })
  await expect(reach.getByRole('button', { name: /^Network, 1 this machine's/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('host-proxy-desktop.png') })
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).unsandboxed_proxy).toBe(true)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('main').getByText(/Seti's proxy on from the next turn/)).toBeVisible()
})
