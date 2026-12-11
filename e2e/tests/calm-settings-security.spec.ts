import type { Page } from '@playwright/test'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { settingsNav } from './support/frame.js'

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const main = (page: Page) => page.getByRole('main')
const strip = (page: Page) => main(page).locator('[data-slot="settings-page"] > .sticky')
const pageButton = (page: Page, name: string) => settingsNav(page).getByRole('button', { name, exact: true })

const SECURITY_PAGES = [
  'Sign-in',
  'Sandbox',
  'Permissions',
  'Connections',
  'Credentials',
  'SSH',
  'Sharing',
  'Audit log',
]

async function openPage(page: Page, name: string): Promise<void> {
  await pageButton(page, name).click()
  await expect(pageButton(page, name)).toHaveAttribute('aria-current', 'page')
  await expect(main(page).getByRole('heading', { name, level: 2, exact: true })).toBeVisible()
}

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('the security and mod pages open from the takeover, each filling the main area', async ({ page }) => {
    await page.goto('/#settings/general')
    await expect(sidebar(page).getByRole('navigation', { name: 'Settings pages' })).toBeVisible()
    for (const name of [...SECURITY_PAGES, 'Mods']) {
      await openPage(page, name)
      await expect(main(page).getByRole('navigation', { name: 'Settings pages' })).toHaveCount(0)
    }
  })

  test('a credential reads as a page under Credentials and goes back to it', async ({ page }) => {
    await page.goto('/#settings/credentials')
    const row = main(page).getByRole('list', { name: 'Credentials' }).getByRole('listitem', { name: 'Default' })
    await row.getByRole('button').click()
    await expect(page).toHaveURL(/#settings\/credentials\/default$/)
    await expect(strip(page)).toContainText('Settings')
    await expect(strip(page)).toContainText('Credentials')
    await expect(strip(page)).toContainText('Default')
    await expect(main(page).getByRole('heading', { name: 'Default', level: 2 })).toBeVisible()
    await expect(main(page).getByRole('region', { name: 'GitHub tokens' })).toHaveCSS('border-top-left-radius', '16px')
    await expect(pageButton(page, 'Credentials')).toHaveAttribute('aria-current', 'page')
    await main(page).getByRole('button', { name: 'Back to credentials' }).click()
    await expect(page).toHaveURL(/#settings\/credentials$/)
  })

  test("a mod's page reads as a page under Mods, and its tabs still switch", async ({ page }) => {
    await page.goto('/#settings/mods')
    await main(page).getByRole('region', { name: 'Mods' }).getByRole('button', { name: 'Open Weather' }).click()
    await expect(main(page).getByRole('heading', { name: 'Weather', level: 2 })).toBeVisible()
    await expect(strip(page)).toContainText('Mods')
    await main(page).getByRole('tab', { name: 'Permissions' }).click()
    await expect(main(page).getByRole('tab', { name: 'Permissions' })).toHaveAttribute('aria-selected', 'true')
    await main(page).getByRole('button', { name: 'Back to mods' }).click()
    await expect(main(page).getByRole('heading', { name: 'Mods', level: 2 })).toBeVisible()
  })

  test('an intact audit chain reads as plain text, and a new connection still opens its dialog', async ({ page }) => {
    await page.goto('/#settings/audit')
    const chain = main(page).getByRole('status', { name: 'Audit chain intact' })
    await expect(chain).toBeVisible()
    await expect(chain).toHaveCSS('color', await tokenColour(page, '--muted-foreground'))

    await pageButton(page, 'Connections').click()
    await main(page).getByRole('button', { name: 'Connection', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })
})

test('with the Calm layout off, a credential keeps its classic header and the chain its colour', async ({ page }) => {
  await page.goto('/#settings/credentials/default')
  await expect(page.locator('html')).not.toHaveAttribute('data-layout')
  await expect(main(page).getByRole('heading', { name: 'Default', level: 2 })).toBeVisible()
  await expect(main(page).locator('[data-slot="settings-page"]')).toHaveCount(0)
  await expect(main(page).getByRole('region', { name: 'GitHub tokens' })).toHaveCSS('border-top-left-radius', '0px')
  await page.goto('/#settings/audit')
  const chain = main(page).getByRole('status', { name: 'Audit chain intact' })
  await expect(chain).toHaveCSS('color', await tokenColour(page, '--success'))
})
