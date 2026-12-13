import type { Locator, Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { openAgentSettings } from './support/agent-settings.js'
import { expect, test, unique } from './support/fixtures.js'
import { appHeader, fromMore } from './support/frame.js'
import { expectFitsPhone } from './support/phone-layout.js'

const box = async (locator: Locator) =>
  locator.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
  })

/** Turns the phone sideways, keeping its touch screen. */
async function sideways(page: Page): Promise<void> {
  const size = page.viewportSize() ?? { width: 390, height: 844 }
  await page.setViewportSize({ width: size.height, height: size.width })
}

test('turned sideways the sky strip steps aside and the page header takes the top', async ({ page }) => {
  await page.goto('/#agents')
  await expect(appHeader(page)).toBeVisible()
  await sideways(page)
  await expect(appHeader(page)).toBeHidden()
  const bar = page.getByRole('main').locator('[data-slot="page-bar"]').filter({ visible: true }).first()
  expect((await box(bar)).top).toBe(0)
  await expect(page.getByRole('navigation', { name: 'Tabs' })).toBeVisible()
  await expectFitsPhone(page, 'sideways agent list')
})

test('the agent name takes the header width the panel button left, then truncates', async ({ page }) => {
  const id = await seedIdleAgent(`${unique('Phone header room')} with a name long enough to need cutting short`)
  await page.goto(`/#agents/${id}`)
  const header = page.getByTestId('agent-header')
  await expect(header.getByRole('button', { name: 'Panel' })).toHaveCount(0)
  const title = header.getByRole('heading', { level: 2 })
  await expect(title).toBeVisible()
  expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await expect(title).toHaveCSS('text-overflow', 'ellipsis')
  const tools = header.locator('[data-slot="tools"]')
  expect((await box(tools)).left - (await box(title)).right).toBeLessThanOrEqual(8)
})

test('a group chat message keeps Copy on its author line on a phone, with no row of its own', async ({ page }) => {
  await page.goto('/#agents')
  await (await fromMore(page, 'Group chat')).tap()
  const sheet = page.getByRole('dialog', { name: 'Group chat' })
  const text = unique('Phone author line')
  await sheet.getByRole('combobox', { name: 'Message the group' }).fill(text)
  await sheet.getByRole('button', { name: 'Send to the group' }).tap()
  const message = sheet.getByTestId('team-message').filter({ hasText: text })
  await expect(message.getByRole('button', { name: 'Copy reply' })).toHaveCount(1)
  const copy = await box(message.getByRole('button', { name: 'Copy reply' }))
  const time = await box(message.locator('time').first())
  expect(copy.top).toBeLessThan(time.bottom)
  expect(copy.bottom).toBeGreaterThan(time.top)
})

test('the agent settings sheet draws no drag handle, since no sheet swipes away', async ({ page }) => {
  const id = await seedIdleAgent('Phone sheet handle')
  await page.goto(`/#agents/${id}`)
  const sheet = await openAgentSettings(page)
  const pills = await sheet.evaluate(
    (root) =>
      Array.from(root.querySelectorAll('[aria-hidden="true"]')).filter((el) => {
        const rect = el.getBoundingClientRect()
        return rect.width > 20 && rect.width < 60 && rect.height > 0 && rect.height < 10
      }).length,
  )
  expect(pills).toBe(0)
  const title = await box(sheet.getByRole('heading', { name: 'Agent settings' }))
  expect(title.top - (await box(sheet)).top).toBeGreaterThanOrEqual(12)
})
