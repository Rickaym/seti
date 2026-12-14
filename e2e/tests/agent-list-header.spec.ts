import type { Locator, Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { openAgentSettings, showSection } from './support/agent-settings.js'
import { tokenColour, typeOf } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { listMenuButton, sectionButton, sidebar } from './support/frame.js'

/** The row atop the sidebar that holds New agent and Search. */
const topRow = (page: Page) => sidebar(page).getByRole('button', { name: 'New agent', exact: true }).locator('..')

/** Every control of the header lies inside it and nothing scrolls sideways. */
async function expectFits(header: Locator, where: string): Promise<void> {
  const fit = await header.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const outside = [...element.querySelectorAll('button, h1')].filter((child) => {
      const rect = child.getBoundingClientRect()
      return rect.left < box.left - 0.5 || rect.right > box.right + 0.5
    })
    return { overflow: element.scrollWidth - element.clientWidth, outside: outside.length }
  })
  expect(fit, where).toEqual({ overflow: 0, outside: 0 })
}

test('the sidebar keeps New agent, Search and one list menu, and fits the narrowest sidebar', async ({ page }) => {
  const id = await seedIdleAgent('List header fit')
  await page.goto(`/#agents/${id}`)
  const top = topRow(page)
  const heading = sidebar(page).locator('[data-list-heading]').first()
  await expect(top.getByRole('button')).toHaveCount(2)
  await expect(top.getByRole('button', { name: 'Search', exact: true })).toBeVisible()
  await expect(heading.getByRole('button')).toHaveCount(1)
  await expect(listMenuButton(sidebar(page))).toHaveAttribute('aria-haspopup', 'menu')
  await expectFits(top, 'default width')
  await expectFits(heading, 'default width')

  const handle = page.getByRole('separator', { name: 'Resize sidebar' })
  await handle.focus()
  await page.keyboard.press('Home')
  const min = await handle.getAttribute('aria-valuemin')
  await expect(handle).toHaveAttribute('aria-valuenow', min ?? '')
  await expectFits(top, 'narrowest sidebar')
  await expectFits(heading, 'narrowest sidebar')

  await page.keyboard.press('Alt+g')
  await expect(page.getByTestId('agent-grid')).toBeVisible()
  await expect(top.getByRole('button')).toHaveCount(2)
  await expectFits(top, 'narrowest sidebar in grid mode')
  await page.keyboard.press('Alt+g')
})

test('the workspace row atop the sidebar is set like the section rows under it', async ({ page }) => {
  const id = await seedIdleAgent('Workspace row type')
  await page.goto(`/#agents/${id}`)
  const workspace = sidebar(page).getByRole('button', { name: /^Workspace: / })
  const requests = sectionButton(page, 'Requests', { exact: true })
  await expect(requests).not.toHaveAttribute('aria-current', 'page')
  expect(await typeOf(workspace)).toBe(await typeOf(requests))
  expect(await typeOf(workspace)).toMatch(/^14px \| 20px \| 400 /)
  const colour = await workspace.evaluate((el) => getComputedStyle(el).color)
  expect(colour).toBe(await requests.evaluate((el) => getComputedStyle(el).color))
  expect(colour).not.toBe(await tokenColour(page, '--foreground'))
})

test('the list menu works from the keyboard and switches to the archived list and back', async ({ page }) => {
  const id = await seedIdleAgent('List menu keys')
  await page.goto(`/#agents/${id}`)
  const more = listMenuButton(sidebar(page))
  await expect(more).toHaveAttribute('aria-haspopup', 'menu')
  await more.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Archived' })).toHaveAttribute('aria-checked', 'false')
  await expect(menu.getByRole('menuitem', { name: 'Import sessions' })).toHaveAttribute('aria-keyshortcuts', 'Alt+I')
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Archive agents' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Archived' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'Import sessions' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(more).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Archive agents' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Archived' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()

  const list = sidebar(page)
  await expect(list.getByText('Archived, read-only')).toBeVisible()
  await expect(list.getByRole('searchbox', { name: 'Filter agents' })).toHaveCount(0)
  await list.getByRole('button', { name: 'Active', exact: true }).click()
  await expect(list.getByRole('searchbox', { name: 'Filter agents' }), 'the filter waits to be asked for').toHaveCount(
    0,
  )
  await page.keyboard.press('Alt+/')
  await expect(list.getByRole('searchbox', { name: 'Filter agents' })).toBeFocused()
  await expect(list.locator('[data-task-id] time'), 'agent rows show no age').toHaveCount(0)
  await page.keyboard.press('Escape')

  await more.click()
  await page.getByRole('menuitem', { name: 'Import sessions' }).click()
  await expect(page.getByRole('dialog', { name: 'Import sessions' })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('the settings tabs move with arrow keys and each holds its rows', async ({ page }) => {
  const id = await seedIdleAgent('Settings tabs keys')
  await page.goto(`/#agents/${id}`)
  const dialog = await openAgentSettings(page)
  const general = dialog.getByRole('tab', { name: 'General' })
  await general.focus()
  for (const [name, row] of [
    ['Access', 'Credentials'],
    ['Team', 'Group chat'],
    ['Session', 'Memory'],
  ] as const) {
    await page.keyboard.press('ArrowRight')
    await expect(dialog.getByRole('tab', { name })).toBeFocused()
    await expect(dialog.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.getByRole('tabpanel', { name }).locator('dt', { hasText: row })).toBeVisible()
  }
  await showSection(dialog, 'General')
  await expect(dialog.getByRole('combobox', { name: 'Credentials' })).toHaveCount(0)
  await showSection(dialog, 'Access')
  await expect(dialog.getByRole('combobox', { name: 'Credentials' })).toBeVisible()
  await showSection(dialog, 'Session')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await page.keyboard.press('Control+k')
  await page.getByRole('combobox').fill('>change role')
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true')
  await expect(dialog.getByRole('combobox', { name: 'Role' })).toBeFocused()
})
