import type { Page } from '@playwright/test'
import { expect, test, toasts } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { freshRelease, notesOf } from './support/release-update.js'
import { showNotices } from './support/request-notices.js'
import { fakeUpgrade, RUNNING } from './support/seti-upgrade.js'

const notice = (page: Page, version: string) =>
  page.getByRole('main').locator(`[data-update="available"][data-release="${version}"]`)
/** The faked restart refuses the page's requests, as a restarting Seti does. */
test.use({ allowedConsoleErrors: [/net::ERR_CONNECTION_REFUSED/] })

const currentStep = (page: Page) => page.getByRole('list', { name: 'Update steps' }).locator('[aria-current="step"]')

test('on a phone Update confirms with the notes, shows the steps through the restart, and the new version', async ({
  page,
}) => {
  const version = freshRelease()
  const runner = await fakeUpgrade(page, version, { notes: notesOf(version), turns: 1 })
  await page.goto('/#settings/about')
  const update = notice(page, version).getByRole('button', { name: 'Update', exact: true })
  await expectTouchTarget(update, 'Update')
  await expectFitsPhone(page, 'About with Update')
  await update.tap()

  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('region', { name: 'Upgrade notes' })).toContainText('Re-pair the phone app once')
  await expect(dialog).toContainText('1 agent is in the middle of a turn.')
  const confirm = dialog.getByRole('button', { name: 'Update' })
  await expectTouchTarget(confirm, 'the confirming Update')
  await expectFitsPhone(page, 'the Update confirm step')
  await confirm.tap()
  await expect(currentStep(page)).toHaveText('Downloading')

  runner.restart()
  await expect(dialog).toContainText('Seti is restarting; this page reconnects by itself.')
  runner.end('succeeded')
  await expect(dialog).toHaveAccessibleName(`Seti is now ${version}`)
  await dialog.getByRole('button', { name: 'Close' }).tap()
  await expect(dialog).toHaveCount(0)
})

test('on a phone a failed update leaves a notice whose details show where Seti stayed and the log', async ({
  page,
}) => {
  const version = freshRelease()
  const runner = await fakeUpgrade(page, version, { notes: [], turns: 0 })
  await page.goto('/#settings/about')
  await notice(page, version).getByRole('button', { name: 'Update', exact: true }).tap()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Update' }).tap()
  await expect(currentStep(page)).toHaveText('Downloading')
  await dialog.getByRole('button', { name: 'Close' }).tap()
  const details = notice(page, version).getByRole('button', { name: 'Details' })
  await expectTouchTarget(details, 'Details of the running update')

  runner.end('failed')
  const failed = toasts(page).filter({ hasText: `Seti did not update to ${version}` })
  await expect(failed).toBeVisible()
  await showNotices(page)
  const sheet = page.getByRole('dialog', { name: 'Notifications' })
  await expect(sheet).toContainText(`Seti went back to ${RUNNING}`)
  await sheet.getByRole('button', { name: 'Details' }).tap()
  await expect(page.getByLabel('Update log')).toContainText('FAIL  Upgrade failed')
  await expectFitsPhone(page, 'the failed update')
})
