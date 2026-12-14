import { seedIdleAgent } from './support/agent-chrome.js'
import { openAgentSettings, showSection, type SettingsSection } from './support/agent-settings.js'
import { typeOf } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { menu, menuButton as moreTab } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('the phone Agents page is titled by its workspace, with the list menu as its one control', async ({ page }) => {
  await seedIdleAgent('Phone list header')
  await page.goto('/#agents')
  const header = page
    .locator('[data-slot="page-bar"]')
    .filter({ has: page.getByRole('heading', { name: 'Agents', level: 1 }) })
  await expect(header.getByRole('button')).toHaveCount(2)
  const title = header.getByRole('button', { name: /^Workspace: / })
  await expectTouchTarget(title, 'workspace title')
  await expect(title).toHaveCSS('font-size', '18px')
  await expect(title).toHaveCSS('font-weight', '600')
  expect(await typeOf(title)).toContain('Source Serif 4')
  expect(await header.evaluate((element) => (element as HTMLElement).offsetHeight)).toBe(56)
  await expectTouchTarget(header.getByRole('button', { name: 'More list actions' }), 'More list actions', 'both')
  await expect(page.getByRole('main').getByRole('button', { name: /^(New agent|Filter agents)$/ })).toHaveCount(0)
  expect(await header.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
  await expectFitsPhone(page, 'agent list header')

  await header.getByRole('button', { name: 'More list actions' }).tap()
  for (const item of [
    page.getByRole('menuitemcheckbox', { name: 'Filter agents' }),
    page.getByRole('menuitemcheckbox', { name: 'Archive agents' }),
    page.getByRole('menuitemcheckbox', { name: 'Archived' }),
    page.getByRole('menuitem', { name: 'Import sessions' }),
  ]) {
    await expect(item).toBeInViewport({ ratio: 0.99 })
    await expectTouchTarget(item)
  }
  await page.getByRole('menuitemcheckbox', { name: 'Archived' }).tap()
  await expect(page.getByRole('main').getByText('Archived, read-only')).toBeVisible()
  await expectTouchTarget(page.getByRole('main').getByRole('button', { name: 'Active', exact: true }), 'Active', 'both')
})

test('the workspace title is set like every other phone page title', async ({ page }) => {
  await seedIdleAgent('Phone title type')
  await page.goto('/#agents')
  const workspace = await typeOf(page.getByRole('button', { name: /^Workspace: / }))
  const main = page.getByRole('main')
  const titles = [
    ['home', main.getByRole('heading', { name: 'Home', level: 1 })],
    ['requests', main.getByRole('heading', { name: 'Requests', level: 1 })],
    ['settings', main.getByRole('heading', { name: 'Settings', level: 1 })],
    ['settings/general', main.getByRole('heading', { name: 'General', level: 2 })],
    ['context', main.getByRole('heading', { name: 'Context', level: 1 })],
  ] as const
  for (const [hash, heading] of titles) {
    await page.goto(`/#${hash}`)
    expect(await typeOf(heading), hash).toBe(workspace)
  }
  await moreTab(page).tap()
  expect(await typeOf(menu(page).getByRole('heading', { name: 'More', level: 1 })), 'more').toBe(workspace)
})

test('every settings tab is reachable on a phone with touch-sized tabs and the actions in view', async ({ page }) => {
  const id = await seedIdleAgent('Phone settings tabs')
  await page.goto(`/#agents/${id}`)
  const sheet = await openAgentSettings(page)
  const sections: readonly SettingsSection[] = ['General', 'Access', 'Team', 'Session']
  for (const name of sections) {
    const tab = sheet.getByRole('tab', { name })
    await expect(tab).toBeInViewport({ ratio: 1 })
    await expectTouchTarget(tab, name)
    const panel = await showSection(sheet, name)
    await expect(panel.locator('dt').first()).toBeInViewport()
    await expect(sheet.getByRole('button', { name: 'Archive', exact: true })).toBeInViewport({ ratio: 1 })
    await expectFitsPhone(page, `${name} settings tab`)
  }
})

test('the agent filter on a phone opens and closes from the list menu', async ({ page }) => {
  await seedIdleAgent('Phone filter alpha')
  await seedIdleAgent('Phone filter beta')
  await page.goto('/#agents')
  const main = page.getByRole('main')
  const field = main.getByRole('searchbox', { name: 'Filter agents' })
  await expect(field).toHaveCount(0)

  const menuButton = main.getByRole('button', { name: 'More list actions' })
  const item = page.getByRole('menuitemcheckbox', { name: 'Filter agents' })
  await menuButton.tap()
  await item.tap()
  await expect(field).toBeFocused()
  await field.fill('alpha')
  await expect(main.getByText('Phone filter alpha')).toBeVisible()
  await expect(main.getByText('Phone filter beta')).toHaveCount(0)
  // A tap during the menu's fade-out is dropped; no person taps that fast after choosing.
  await expect(page.getByRole('menu')).toHaveCount(0)

  await menuButton.tap()
  await expect(item).toHaveAttribute('aria-checked', 'true')
  await item.tap()
  await expect(field).toHaveCount(0)
  await expect(main.getByText('Phone filter beta')).toBeVisible()
})
