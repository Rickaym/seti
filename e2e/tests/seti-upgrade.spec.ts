import type { Page } from '@playwright/test'
import { expect, test, toasts } from './support/fixtures.js'
import { freshRelease, notesOf, releaseUpdate, serveReleaseUpdate } from './support/release-update.js'
import { fakeUpgrade, RUNNING } from './support/seti-upgrade.js'

const notice = (page: Page, version: string) =>
  page.getByRole('main').locator(`[data-update="available"][data-release="${version}"]`)
/** The faked restart refuses the page's requests, as a restarting Seti does. */
test.use({ allowedConsoleErrors: [/net::ERR_CONNECTION_REFUSED/] })

const currentStep = (page: Page) => page.getByRole('list', { name: 'Update steps' }).locator('[aria-current="step"]')

test('Update confirms with the upgrade notes, shows each step through the restart, and says Seti is now the new version', async ({
  page,
}) => {
  const version = freshRelease()
  const runner = await fakeUpgrade(page, version, { notes: notesOf(version), turns: 2 })
  await page.goto('/#settings/about')
  const about = notice(page, version)
  await expect(about).toContainText('Restarts Seti; agents mid-turn resume once it is back.')
  await expect(about.getByLabel('Update command', { exact: true })).toHaveCount(0)
  await about.getByRole('button', { name: 'Update', exact: true }).click()

  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAccessibleName(`Update to Seti ${version}`)
  await expect(dialog.getByRole('region', { name: 'Upgrade notes' })).toContainText(
    'Re-pair the phone app once after upgrading.',
  )
  await expect(dialog).toContainText('2 agents are in the middle of a turn.')
  await dialog.getByRole('button', { name: 'Update' }).click()
  await expect(currentStep(page)).toHaveText('Downloading')
  expect(runner.posted).toEqual([{ version }])

  runner.step('installing')
  await expect(currentStep(page)).toHaveText('Installing')
  runner.restart()
  await expect(dialog).toContainText('Seti is restarting; this page reconnects by itself.')
  runner.end('succeeded')
  await expect(dialog).toHaveAccessibleName(`Seti is now ${version}`)
  await expect(dialog).toContainText('This page loads the new version by itself.')
  await expect(dialog).toContainText('The download was verified against its build attestation.')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(toasts(page).filter({ hasText: `Seti is now ${version}` })).toHaveCount(0)
})

test('a failed update leaves a notice that stays, whose details say where Seti stayed and show the log', async ({
  page,
}) => {
  const version = freshRelease()
  const runner = await fakeUpgrade(page, version, { notes: [], turns: 0 })
  await page.goto('/#settings/about')
  await notice(page, version).getByRole('button', { name: 'Update', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('region', { name: 'Upgrade notes' })).toHaveCount(0)
  await expect(dialog).toContainText('No agent is in the middle of a turn.')
  await dialog.getByRole('button', { name: 'Update' }).click()
  await expect(currentStep(page)).toHaveText('Downloading')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(notice(page, version)).toContainText(`Updating to Seti ${version}: starting`)

  runner.end('failed')
  const failed = toasts(page).filter({ hasText: `Seti did not update to ${version}` })
  await expect(failed).toContainText(`Seti went back to ${RUNNING}`)
  await failed.getByRole('button', { name: 'Details' }).click()
  await expect(dialog).toHaveAccessibleName(`Seti did not update to ${version}`)
  await expect(dialog).toContainText(`Seti went back to ${RUNNING}.`)
  await expect(dialog).toContainText('Checksum only: the download matched its SHA256SUMS')
  await expect(dialog.getByLabel('Update log')).toContainText('FAIL  Upgrade failed; Seti 9.0.0 runs again.')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
})

test('where Seti cannot upgrade itself, About shows the command and no Update', async ({ page }) => {
  const version = freshRelease()
  await serveReleaseUpdate(page, releaseUpdate(version, notesOf(version)))
  const answered = page.waitForResponse((res) => res.url().endsWith('/api/system/upgrade'))
  await page.goto('/#settings/about')
  expect((await answered).status()).toBe(200)
  const about = notice(page, version)
  await expect(about.getByLabel('Update command', { exact: true })).toHaveText('seti upgrade')
  await expect(about.getByRole('button', { name: 'Update', exact: true })).toHaveCount(0)
})
