import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { resetSampleMod, setModEnabled } from './support/mods.js'

const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name, exact: true })

test.afterEach(async ({ request }) => {
  await resetSampleMod(request)
})

test('a phone mounts no sidebar card, on its tabs or under More', async ({ page, request }) => {
  await setModEnabled(request, 'sample', true)
  const response = await request.patch('/api/mods/sample', { data: { settings: { card: 'line' } } })
  expect(response.status(), await response.text()).toBe(200)
  await page.goto('/#home')
  for (const name of ['Home', 'Agents', 'Requests']) {
    await tab(page, name).tap()
    await expect(tab(page, name)).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('[data-slot="sidebar-card"]')).toHaveCount(0)
  }
  await tab(page, 'More').tap()
  await expect(page.getByRole('group', { name: 'Mods' }).getByRole('button', { name: 'Sample' })).toBeVisible()
  await expect(page.locator('[data-slot="sidebar-card"]')).toHaveCount(0)
  await expect(page.getByText('Hello from the sample card')).toHaveCount(0)
})
