import { agentWithManyHosts, MANY_HOSTS, openAccessEdit, scrollersAbove } from './support/access-scroll.js'
import { expectGroupedSettings, expectStacked, openAgentSettings, showSection } from './support/agent-settings.js'
import { expectSidebarFooter, sectionTabs, shootSettings } from './support/calm-agent-settings.js'
import { startCalm } from './support/calm-layout.js'
import { idleAgent } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { resetThemes } from './support/themes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await resetThemes(request)
})

test('with the Calm layout off the phone settings sheet keeps its square corners and underlined tabs', async ({
  page,
  request,
}) => {
  await page.goto(`/#agents/${await idleAgent(request)}`)
  const dialog = await openAgentSettings(page)
  await expect(sectionTabs(dialog)).toHaveAttribute('data-variant', 'line')
  expect(await dialog.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('0px')
})

test('the Calm settings sheet on a phone has a segmented control, touch-sized tabs and the lifecycle in reach', async ({
  page,
  request,
}) => {
  await startCalm(page)
  await page.goto(`/#agents/${await idleAgent(request)}`)
  const dialog = await openAgentSettings(page)
  await expect(sectionTabs(dialog)).toHaveAttribute('data-variant', 'default')
  expect(await dialog.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('22px')
  for (const tab of await sectionTabs(dialog).getByRole('tab').all()) {
    await expectTouchTarget(tab)
  }
  await expectGroupedSettings(dialog)
  await expectSidebarFooter(page, dialog)
  await expectFitsPhone(page, 'the Calm agent settings')
  const access = await showSection(dialog, 'Access')
  await expectStacked(access, 'Services')
  await page.getByRole('button', { name: 'Close agent settings' }).tap()
  await expect(dialog).toHaveCount(0)
})

test('the Calm access edit view fills the phone and keeps one scroll with Show all hosts', async ({ page }) => {
  await startCalm(page)
  const id = await agentWithManyHosts('Calm phone hosts')
  const access = await openAccessEdit(page, id)
  const viewport = page.viewportSize()
  await expect.poll(async () => (await access.boundingBox())?.x, 'the view settles at the left edge').toBe(0)
  const box = await access.boundingBox()
  expect(box?.width).toBe(viewport?.width)
  expect(Math.round(box?.height ?? 0)).toBe(viewport?.height)
  const hosts = access.getByRole('region', { name: 'Own hosts' })
  const more = hosts.getByRole('button', { name: `Show all ${String(MANY_HOSTS)}` })
  await more.scrollIntoViewIfNeeded()
  await more.tap()
  const lastHost = hosts.getByRole('listitem').last()
  await lastHost.scrollIntoViewIfNeeded()
  await expect(lastHost).toBeInViewport()
  expect(await scrollersAbove(lastHost)).toBe(1)
})

test('the Calm agent settings on a phone in each bundled theme, dark and light', async ({ page, request }, info) => {
  test.setTimeout(180_000)
  await startCalm(page)
  const id = await idleAgent(request)
  expect(await shootSettings(page, request, info, { id, device: 'phone' })).toBe(30)
})
