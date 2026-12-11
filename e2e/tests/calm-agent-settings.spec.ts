import { agentWithManyHosts, MANY_HOSTS, openAccessEdit, scrollersAbove } from './support/access-scroll.js'
import { expectGroupedSettings, openAgentSettings, settingsDialog } from './support/agent-settings.js'
import { expectSidebarFooter, sectionTabs, shootSettings } from './support/calm-agent-settings.js'
import { startCalm } from './support/calm-layout.js'
import { idleAgent } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { resetThemes } from './support/themes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, viewport: { width: 1440, height: 900 } })

test.afterEach(async ({ request }) => {
  await resetThemes(request)
})

test('with the Calm layout off the agent settings keep their labelled cog, underlined tabs and width', async ({
  page,
  request,
}) => {
  await page.goto(`/#agents/${await idleAgent(request)}`)
  const cog = page.getByRole('main').getByRole('button', { name: 'Agent settings' })
  await expect(cog.getByText('Settings', { exact: true })).toBeVisible()
  const dialog = await openAgentSettings(page)
  await expect(sectionTabs(dialog)).toHaveAttribute('data-variant', 'line')
  expect((await dialog.boundingBox())?.width).toBe(416)
  const radius = await dialog.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)
  expect(radius).toBe('0px')
})

test('the Calm cog opens a rounded popover with a segmented control and the lifecycle footer on every tab', async ({
  page,
  request,
}) => {
  await startCalm(page)
  await page.goto(`/#agents/${await idleAgent(request)}`)
  const cog = page.getByRole('main').getByRole('button', { name: 'Agent settings' })
  await expect(cog).toBeVisible()
  await expect(cog.getByText('Settings', { exact: true })).toBeHidden()
  const dialog = await openAgentSettings(page)
  await expect(sectionTabs(dialog)).toHaveAttribute('data-variant', 'default')
  expect((await dialog.boundingBox())?.width).toBe(460)
  expect(await dialog.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('14px')
  await expectGroupedSettings(dialog)
  await expectSidebarFooter(page, dialog)

  const general = dialog.getByRole('tabpanel', { name: 'General' })
  await dialog.getByRole('tab', { name: 'General', exact: true }).click()
  const role = general.locator('dt').filter({ hasText: /^Role$/ })
  const control = role.locator('xpath=following-sibling::dd[1]').locator(':scope > *').first()
  const [panel, box] = [await general.boundingBox(), await control.boundingBox()]
  expect(
    (panel?.x ?? 0) + (panel?.width ?? 0) - ((box?.x ?? 0) + (box?.width ?? 0)),
    'Role ends at the right',
  ).toBeLessThan(20)

  await page.keyboard.press('Escape')
  await expect(settingsDialog(page)).toHaveCount(0)
})

test('the Calm access edit view keeps one scroll, Show all hosts and the Workers line', async ({ page }) => {
  await startCalm(page)
  const id = await agentWithManyHosts('Calm many hosts')
  const access = await openAccessEdit(page, id)
  expect(await access.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('16px')
  await expect(access.getByRole('region', { name: 'Workers' })).toBeVisible()
  const hosts = access.getByRole('region', { name: 'Own hosts' })
  const more = hosts.getByRole('button', { name: `Show all ${String(MANY_HOSTS)}` })
  await more.scrollIntoViewIfNeeded()
  await more.click()
  await expect(hosts.getByRole('listitem')).toHaveCount(MANY_HOSTS)
  const lastHost = hosts.getByRole('listitem').last()
  await lastHost.scrollIntoViewIfNeeded()
  await expect(lastHost).toBeInViewport()
  expect(await scrollersAbove(lastHost), 'the open host list scrolls with the view').toBe(1)
})

test('the Calm agent settings in each bundled theme, dark and light', async ({ page, request }, info) => {
  test.setTimeout(180_000)
  await startCalm(page)
  const id = await idleAgent(request)
  expect(await shootSettings(page, request, info, { id, device: 'desktop' })).toBe(30)
})
