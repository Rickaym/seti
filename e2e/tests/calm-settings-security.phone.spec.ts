import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Tabs' })
const more = (page: Page) => page.getByRole('region', { name: 'More' })
const main = (page: Page) => page.getByRole('main')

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

  test('every security and mod page opens from More as a full screen that fits', async ({ page }) => {
    test.slow()
    for (const name of ['Sign-in', 'Sandbox', 'Permissions', 'Connections', 'Credentials']) {
      await fromMore(page, name)
      await expectFitsPhone(page, `${name} in the Calm layout`)
    }
    for (const name of ['SSH', 'Sharing', 'Audit log', 'Mods']) {
      await fromMore(page, name)
      await expectFitsPhone(page, `${name} in the Calm layout`)
    }
  })

  test('a credential and a mod open as their own screens and go back', async ({ page }) => {
    await fromMore(page, 'Credentials')
    const row = main(page).getByRole('list', { name: 'Credentials' }).getByRole('listitem', { name: 'Default' })
    await row.getByRole('button').tap()
    await expect(main(page).getByRole('heading', { name: 'Default', level: 2 })).toBeVisible()
    await expectFitsPhone(page, 'a credential in the Calm layout')
    await main(page).getByRole('button', { name: 'Back to credentials' }).tap()
    await expect(page).toHaveURL(/#settings\/credentials$/)

    await fromMore(page, 'Mods')
    await main(page).getByRole('region', { name: 'Mods' }).getByRole('button', { name: 'Open Weather' }).tap()
    await expect(main(page).getByRole('heading', { name: 'Weather', level: 2 })).toBeVisible()
    await main(page).getByRole('tab', { name: 'Settings' }).tap()
    await expect(main(page).getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true')
    await expectFitsPhone(page, "a mod's page in the Calm layout")
    await main(page).getByRole('button', { name: 'Back to mods' }).tap()
    await expect(main(page).getByRole('heading', { name: 'Mods', level: 2 })).toBeVisible()
  })
})

test('with the Calm layout off a credential keeps its classic phone header', async ({ page }) => {
  await page.goto('/#settings/credentials/default')
  await expect(page.locator('html')).not.toHaveAttribute('data-layout')
  await expect(main(page).getByRole('heading', { name: 'Default', level: 2 })).toBeVisible()
  await expect(main(page).locator('[data-slot="settings-page"]')).toHaveCount(0)
})
