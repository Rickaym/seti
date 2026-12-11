import type { Page } from '@playwright/test'
import { fontOf } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { settingsNav, settingsPageButton } from './support/frame.js'

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const main = (page: Page) => page.getByRole('main')
const card = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const hashOf = (page: Page) => new URL(page.url()).hash

const APP_PAGES = ['General', 'Notifications', 'EA', 'JSON']
const AGENT_PAGES = ['Lifecycle', 'Repos', 'Resources', 'Usage', 'Runtimes', 'Storage', 'Channels']
const CAPABILITY_PAGES = ['MCP servers', 'Skills', 'Shared tools', 'Plugins']

const pageButton = (page: Page, name: string) => settingsNav(page).getByRole('button', { name, exact: true })

async function openPage(page: Page, name: string): Promise<void> {
  await pageButton(page, name).click()
  await expect(pageButton(page, name)).toHaveAttribute('aria-current', 'page')
  await expect(main(page).getByRole('heading', { name, level: 2, exact: true })).toBeVisible()
}

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('Settings takes over the sidebar under a Back row, and each page fills the main area', async ({ page }) => {
    test.slow()
    await page.goto('/#home')
    await sidebar(page).getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Settings' }).click()
    await expect.poll(() => hashOf(page)).toBe('#settings')
    await expect(sidebar(page).getByRole('heading', { name: 'Settings', level: 2 })).toBeVisible()
    await expect(sidebar(page).getByRole('button', { name: 'Back', exact: true })).toBeVisible()
    await expect(settingsNav(page)).toBeVisible()
    await expect(sidebar(page).getByRole('navigation', { name: 'Settings pages' })).toBeVisible()
    await expect(main(page).getByRole('navigation', { name: 'Settings pages' })).toHaveCount(0)
    await expect(settingsNav(page).getByRole('group')).toHaveText([
      /^App/,
      /^Agents/,
      /^Capabilities/,
      /^Security/,
      /^Mods/,
    ])

    for (const name of [...APP_PAGES, ...AGENT_PAGES, ...CAPABILITY_PAGES]) {
      await openPage(page, name)
    }
    const title = main(page).getByRole('heading', { name: 'Plugins', level: 2 })
    expect(await fontOf(title)).toContain('Source Serif 4')

    await sidebar(page).getByRole('button', { name: 'Back', exact: true }).click()
    await expect.poll(() => hashOf(page)).toBe('#home')
    await expect(sidebar(page).getByRole('navigation', { name: 'Settings pages' })).toHaveCount(0)
  })

  test('a page reads as a title, its purpose and rounded cards of rows', async ({ page }) => {
    await page.goto('/#settings/general')
    const strip = main(page).locator('.sticky').first()
    await expect(strip).toContainText('Settings')
    await expect(strip).toContainText('General')
    await expect(main(page).getByText('What Seti calls you and how it looks in this browser.')).toBeVisible()
    const transcripts = card(page, 'Transcripts')
    await expect(transcripts).toHaveCSS('border-top-left-radius', '16px')
    const group = transcripts.getByRole('switch', { name: 'Group calls' })
    const before = await group.isChecked()
    await group.click()
    await expect(group).toBeChecked({ checked: !before })
    await group.click()
    await expect(group).toBeChecked({ checked: before })
  })

  test('one change on an Agents page and one on a Capabilities page', async ({ page }) => {
    await page.goto('/#settings/agents')
    const resume = card(page, 'Restarts').getByRole('switch', { name: 'Resume' })
    await expect(resume).toBeChecked()
    await resume.click()
    await expect(resume).not.toBeChecked()
    await resume.click()
    await expect(resume).toBeChecked()

    await settingsPageButton(page, 'MCP servers').click()
    await main(page).getByRole('button', { name: 'Add MCP server' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })
})

test('with the Calm layout off, settings keep their own list and square cards', async ({ page }) => {
  await page.goto('/#settings/general')
  await expect(page.locator('html')).not.toHaveAttribute('data-layout')
  await expect(main(page).getByRole('navigation', { name: 'Settings pages' })).toBeVisible()
  await expect(sidebar(page).getByRole('button', { name: 'Back', exact: true })).toHaveCount(0)
  await expect(card(page, 'Transcripts')).toHaveCSS('border-top-left-radius', '0px')
  await expect(main(page).getByRole('heading', { name: 'General', level: 2 })).toHaveCSS('font-size', '18px')
  await expect(main(page).locator('[data-slot="settings-page"]')).toHaveCount(0)
})
