import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { statusBar } from './support/frame.js'
import { freshRelease, notesOf, releaseUpdate, serveReleaseUpdate } from './support/release-update.js'

const about = (page: Page) => page.getByRole('main')

test('a newer release shows in the status line and About with its notes and the command, until dismissed', async ({
  page,
}) => {
  const version = freshRelease()
  await serveReleaseUpdate(page, releaseUpdate(version, notesOf(version)))
  await page.goto('/')
  const item = statusBar(page).getByRole('button', { name: `Seti ${version} is available and has upgrade notes` })
  await expect(item).toHaveText(`Seti ${version}, upgrade notes`)
  await item.click()
  await expect(page).toHaveURL(/#settings\/about$/)

  const update = about(page).locator(`[data-update="available"][data-release="${version}"]`)
  await expect(update).toContainText(`Seti ${version} is available`)
  await expect(update.getByRole('link', { name: 'Release' })).toHaveAttribute(
    'href',
    `https://github.com/owner/seti/releases/tag/v${version}`,
  )
  await expect(update.getByRole('region', { name: 'Upgrade notes' })).toContainText(
    'Re-pair the phone app once after upgrading.',
  )
  await expect(update.getByRole('region', { name: 'Features' })).toContainText('a release install says when')
  const fixes = update.getByRole('region', { name: 'Fixes' })
  await expect(fixes).toContainText('<b>raw</b> stays text')
  await expect(fixes.locator('b')).toHaveCount(0)
  await expect(fixes.locator('strong')).toHaveText('this')
  await expect(update.getByLabel('Update command', { exact: true })).toHaveText('seti upgrade')
  await expect(update.getByRole('button', { name: 'Update command' })).toBeVisible()

  await update.getByRole('button', { name: 'Dismiss' }).click()
  await expect(update.getByRole('button', { name: 'Dismiss' })).toHaveCount(0)
  await expect(item).toHaveCount(0)
  await expect(update.getByLabel('Update command', { exact: true })).toHaveText('seti upgrade')
  await page.reload()
  await expect(about(page).locator(`[data-release="${version}"]`)).toBeVisible()
  await expect(statusBar(page).getByRole('button', { name: /^Seti .* is available/ })).toHaveCount(0)
})

test('a newer release whose notes could not be read links its release page instead', async ({ page }) => {
  const version = freshRelease()
  await serveReleaseUpdate(page, releaseUpdate(version, null))
  await page.goto('/')
  await expect(statusBar(page).getByRole('button', { name: `Seti ${version} is available` })).toHaveText(
    `Seti ${version} is out`,
  )
  await page.goto('/#settings/about')
  const update = about(page).locator(`[data-release="${version}"]`)
  await expect(update).toContainText('Seti could not read what this release brings.')
  await expect(update.getByRole('link', { name: 'Release notes' })).toHaveAttribute(
    'href',
    `https://github.com/owner/seti/releases/tag/v${version}`,
  )
})
