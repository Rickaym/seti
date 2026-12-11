import type { Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { startCalm } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { resetSampleMod, setModEnabled } from './support/mods.js'

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const sections = (page: Page) => sidebar(page).getByRole('navigation', { name: 'Sections' })
const tools = (page: Page) => sidebar(page).getByRole('navigation', { name: 'Tools' })
const tool = (page: Page, name: string) => tools(page).getByRole('button', { name, exact: true })
const hashOf = (page: Page) => new URL(page.url()).hash

test.afterEach(async ({ request }) => {
  await resetSampleMod(request)
})

test('with the Calm layout off the classic frame stays as it was', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).not.toHaveAttribute('data-layout')
  await expect(
    sidebar(page).getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Agents' }),
  ).toBeVisible()
  await expect(page.getByRole('contentinfo')).toBeVisible()
  await expect(page.locator('[data-frame="calm"]')).toHaveCount(0)
  await expect(tools(page)).toHaveCount(0)
})

test('the Calm frame has the sky bar, the primary rows and the agent list in the sidebar', async ({ page }) => {
  await startCalm(page)
  const id = await seedIdleAgent('Calm frame agent')
  await page.goto('/')
  const bar = page.getByRole('banner')
  const logo = bar.getByRole('img', { name: 'SETI' })
  await expect(logo.locator('.wordmark-logo')).toHaveText('SETI')
  await logo.hover()
  await expect(logo).toHaveAttribute('data-open', 'true')
  await page.mouse.move(600, 400)
  await expect(logo).toHaveAttribute('data-open', 'false')
  await expect(bar.getByRole('button', { name: 'Sidebar' })).toHaveAttribute('aria-expanded', 'true')
  await expect(
    sidebar(page).locator('[data-slot="status-section"]').getByRole('group', { name: 'Work' }),
  ).toBeAttached()
  await expect(page.getByRole('contentinfo')).toHaveCount(0)

  await expect(sections(page).getByRole('button')).toHaveText(['Home', 'Requests', 'EA'])
  await expect(sections(page).getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  await expect(sidebar(page).getByRole('button', { name: 'New agent', exact: true }).first()).toBeVisible()
  await expect(sidebar(page).getByRole('heading', { name: 'Agents', exact: true })).toHaveCount(0)
  await expect(sidebar(page).getByRole('button', { name: 'Filter agents' })).toHaveCount(0)

  await sidebar(page).getByText('Calm frame agent').click()
  await expect.poll(() => hashOf(page)).toBe(`#agents/${id}`)
  await expect(page.getByRole('main').getByText('Calm frame agent').first()).toBeVisible()
  await expect(page.getByRole('main').getByRole('heading', { name: 'Agents', exact: true })).toHaveCount(0)

  await sections(page).getByRole('button', { name: 'EA' }).click()
  await expect.poll(() => hashOf(page)).toBe('#ea')
  await expect(sections(page).getByRole('button', { name: 'EA' })).toHaveAttribute('aria-current', 'page')

  await sidebar(page).getByRole('button', { name: 'Search' }).click()
  await expect(page.getByRole('dialog', { name: 'Search Seti' })).toBeVisible()
})

test('the icon grid opens Terminals, Pad, Context, mod sections and Settings, and marks the page', async ({
  page,
  request,
}) => {
  await setModEnabled(request, 'sample', true)
  await startCalm(page)
  await page.goto('/#home')
  await expect(tool(page, 'Sample')).toBeVisible()
  await expect(tool(page, 'Pad')).toBeVisible()
  const names = await tools(page)
    .getByRole('button')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))
  expect(names).toEqual(['Terminals', 'Pad', 'Context', 'Sample', 'Group chat', 'Settings'])

  await tool(page, 'Sample').click()
  await expect.poll(() => hashOf(page)).toBe('#sample.home')
  await expect(tool(page, 'Sample')).toHaveAttribute('aria-current', 'page')
  await expect(tool(page, 'Sample').locator('[data-current-mark]')).toBeVisible()
  await expect(tool(page, 'Settings').locator('[data-current-mark]')).toHaveCount(0)

  await tool(page, 'Pad').click()
  const pad = page.getByRole('region', { name: 'Pad' })
  await expect(pad).toBeVisible()
  const opened = await pad.boundingBox()
  const side = await sidebar(page).boundingBox()
  expect(opened?.x ?? 0).toBeGreaterThanOrEqual((side?.x ?? 0) + (side?.width ?? 0))
  await tool(page, 'Pad').click()
  await expect(pad).toHaveCount(0)

  await tool(page, 'Terminals').click()
  await expect.poll(() => hashOf(page)).toBe('#agents/terminal')
  await expect(tool(page, 'Terminals')).toHaveAttribute('aria-current', 'page')
  await page.getByRole('main').getByRole('button', { name: 'New terminal' }).click()
  await expect.poll(() => hashOf(page)).toMatch(/^#agents\/terminal\//)
  await expect(tool(page, 'Terminals')).toHaveAttribute('aria-current', 'page')
  await expect(tool(page, 'Terminals')).toHaveAccessibleDescription('1 terminal open')
})

test('Settings and Context take over the sidebar under a Back row', async ({ page }) => {
  await startCalm(page)
  const id = await seedIdleAgent('Agent before settings')
  await page.goto(`/#agents/${id}`)
  await tool(page, 'Settings').click()
  await expect.poll(() => hashOf(page)).toBe('#settings')
  await expect(sidebar(page).getByRole('heading', { name: 'Settings' })).toBeVisible()
  const pages = sidebar(page).getByRole('navigation', { name: 'Settings pages' })
  await expect(pages.getByRole('button', { name: 'General' })).toHaveAttribute('aria-current', 'page')
  await expect(sections(page)).toBeHidden()
  await expect(page.getByRole('main').getByRole('switch', { name: 'Calm layout' })).toBeVisible()
  await expect(tool(page, 'Settings')).toHaveAttribute('aria-current', 'page')

  await pages.getByRole('button', { name: 'Mods' }).click()
  await expect.poll(() => hashOf(page)).toBe('#settings/mods')
  await sidebar(page).getByRole('button', { name: 'Back' }).click()
  await expect.poll(() => hashOf(page)).toBe(`#agents/${id}`)
  await expect(sections(page)).toBeVisible()
  await expect(sidebar(page).getByRole('heading', { name: 'Settings' })).toBeHidden()

  await tool(page, 'Context').click()
  await expect(sidebar(page).getByRole('heading', { name: 'Context' })).toBeVisible()
  await expect(sidebar(page).getByRole('button', { name: 'Refresh' })).toBeVisible()
  await expect(page.getByRole('main').getByRole('heading', { name: 'Context' })).toHaveCount(0)
  await sidebar(page).getByRole('button', { name: 'Back' }).click()
  await expect.poll(() => hashOf(page)).toBe(`#agents/${id}`)
})

test('Ctrl+B collapses the sidebar to a rail and back, kept after a reload', async ({ page }) => {
  await startCalm(page)
  const id = await seedIdleAgent('Agent beside the rail')
  await page.goto('/#home')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'open')
  const toggleBox = async () => page.getByRole('banner').getByRole('button', { name: 'Sidebar' }).boundingBox()
  const openBox = await toggleBox()
  await page.keyboard.press('Control+b')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  const sidebarBox = await sidebar(page).boundingBox()
  expect(sidebarBox?.width).toBeLessThan(80)
  const railBox = await toggleBox()
  expect(railBox).toEqual(openBox)
  const middle = (railBox?.x ?? 0) + (railBox?.width ?? 0) / 2
  expect(Math.abs(middle - ((sidebarBox?.x ?? 0) + (sidebarBox?.width ?? 0) / 2))).toBeLessThan(1)
  await expect(sidebar(page).getByRole('heading', { name: 'Agents', exact: true })).toHaveCount(0)
  await expect(tool(page, 'Settings')).toBeVisible()

  const rail = sidebar(page).getByRole('navigation', { name: 'Agents' })
  await rail.getByRole('button', { name: 'Agent beside the rail, idle' }).click()
  await expect.poll(() => hashOf(page)).toBe(`#agents/${id}`)
  await expect(page.getByRole('main').getByText('Agent beside the rail').first()).toBeVisible()
  await expect(page.getByRole('main').getByRole('heading', { name: 'Agents', exact: true })).toHaveCount(0)

  await page.reload()
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  const toggle = page.getByRole('banner').getByRole('button', { name: 'Sidebar' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'open')
  await expect(page.getByRole('main').getByRole('heading', { name: 'Agents', exact: true })).toHaveCount(0)
})

test('below 1100 pixels the Calm sidebar starts as a rail', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await startCalm(page)
  await page.goto('/#home')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  await expect(page.getByRole('banner').getByRole('button', { name: 'Sidebar' })).toHaveAttribute(
    'aria-expanded',
    'false',
  )
})
