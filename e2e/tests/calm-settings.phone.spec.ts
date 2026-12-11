import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { settingsNav } from './support/frame.js'
import { expectFitsPhone } from './support/phone-layout.js'

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Tabs' })
const more = (page: Page) => page.getByRole('region', { name: 'More' })
const main = (page: Page) => page.getByRole('main')
const hashOf = (page: Page) => new URL(page.url()).hash

async function fromMore(page: Page, name: string): Promise<void> {
  await page.goto('/#home')
  await tabs(page).getByRole('button', { name: 'More', exact: true }).tap()
  await more(page).getByRole('navigation', { name: 'Settings pages' }).getByRole('button', { name, exact: true }).tap()
  await expect(more(page)).toHaveCount(0)
  await expect(main(page).getByRole('heading', { name, level: 2, exact: true })).toBeVisible()
  await expect(tabs(page)).toHaveCount(0)
}

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('More holds the settings groups, and each page is a full screen that fits', async ({ page }) => {
    test.slow()
    await page.goto('/#home')
    await tabs(page).getByRole('button', { name: 'More', exact: true }).tap()
    const groups = more(page).getByRole('navigation', { name: 'Settings pages' })
    await expect(groups.getByRole('group')).toHaveText([/^App/, /^Agents/, /^Capabilities/, /^Security/, /^Mods/])
    await expectFitsPhone(page, 'More with the settings groups')

    for (const name of ['General', 'Notifications', 'EA', 'JSON', 'Lifecycle', 'Repos', 'Resources', 'Usage']) {
      await fromMore(page, name)
      await expectFitsPhone(page, `${name} in the Calm layout`)
    }
    for (const name of ['Runtimes', 'Storage', 'Channels', 'MCP servers', 'Skills', 'Shared tools', 'Plugins']) {
      await fromMore(page, name)
      await expectFitsPhone(page, `${name} in the Calm layout`)
    }

    await main(page).getByRole('button', { name: 'Back to settings' }).tap()
    await expect.poll(() => hashOf(page)).toBe('#settings')
    await expect(settingsNav(page).getByRole('button', { name: 'General', exact: true })).toBeVisible()
    await expectFitsPhone(page, 'the settings groups')
  })

  test('one change in each group of pages from the phone', async ({ page }) => {
    await fromMore(page, 'General')
    const group = main(page).getByRole('region', { name: 'Transcripts' }).getByRole('switch', { name: 'Group calls' })
    const before = await group.isChecked()
    await group.tap()
    await expect(group).toBeChecked({ checked: !before })
    await group.tap()
    await expect(group).toBeChecked({ checked: before })

    await fromMore(page, 'Lifecycle')
    const resume = main(page).getByRole('region', { name: 'Restarts' }).getByRole('switch', { name: 'Resume' })
    await expect(resume).toBeChecked()
    await resume.tap()
    await expect(resume).not.toBeChecked()
    await resume.tap()
    await expect(resume).toBeChecked()

    await fromMore(page, 'MCP servers')
    await main(page).getByRole('button', { name: 'Add MCP server' }).tap()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expectFitsPhone(page, 'Add MCP server')
    await dialog.getByRole('button', { name: 'Close' }).tap()
    await expect(dialog).toBeHidden()
  })
})

test('with the Calm layout off the phone keeps its settings list and no More groups', async ({ page }) => {
  await page.goto('/#settings')
  await expect(page.locator('html')).not.toHaveAttribute('data-layout')
  await expect(main(page).getByRole('navigation', { name: 'Settings pages' }).getByRole('group')).toHaveCount(5)
  await expect(tabs(page)).toHaveCount(0)
  await expect(main(page).locator('[data-slot="settings-page"]')).toHaveCount(0)
})
