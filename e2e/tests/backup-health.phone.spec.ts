import { FAILED_BACKUP, SAME_DISK_BACKUP, scratchBackupFolder, serveBackupHealth } from './support/backup.js'
import { expect, test, toasts } from './support/fixtures.js'
import { failureMark, healthGroup, healthSheet, reachHealthButton } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('on a phone a failed backup turns Health amber and its row opens the Backups card', async ({ page }) => {
  await serveBackupHealth(page, FAILED_BACKUP)
  await page.goto('/#agents')

  const health = await reachHealthButton(page)
  await expect(health).toHaveAttribute('data-tone', 'warning')
  await health.tap()
  const row = healthSheet(page).getByRole('button', { name: /^Backup failed/ })
  await expect(row).toContainText('same disk as the data')
  await expectFitsPhone(page, 'the Status sheet with a failed backup')
  await row.tap()
  await expect(page).toHaveURL(/#settings\/storage$/)

  const card = page.getByRole('main').getByRole('region', { name: 'Backups' })
  await card.scrollIntoViewIfNeeded()
  await expect(card).toContainText('The last backup failed: ENOSPC: no space left on device, write.')
  await expectFitsPhone(page, 'the Storage page with a failed backup')
})

test('on a phone a backup folder on the data disk raises nothing, and waits in the Status sheet', async ({ page }) => {
  await serveBackupHealth(page, SAME_DISK_BACKUP)
  await page.goto('/#agents')
  await expect(failureMark(page)).toHaveCount(0)
  const health = await reachHealthButton(page)
  await expect(healthGroup(page).locator('[data-fold-key="backup"]')).toHaveCount(0)
  await health.tap()
  const row = healthSheet(page).getByRole('button', { name: /^Backup to check/ })
  await expect(row).toHaveAttribute('data-tone', 'default')
  await expect(row).toContainText('same disk as the data')
})

test('a phone sets the backup folder by touch', async ({ page }) => {
  const scratch = scratchBackupFolder()
  try {
    await page.goto('/#settings/storage')
    const card = page.getByRole('main').getByRole('region', { name: 'Backups' })
    const folder = card.getByRole('textbox', { name: 'Backup folder' })
    await folder.scrollIntoViewIfNeeded()
    await folder.tap()
    await folder.fill(scratch.folder)
    const save = card.getByRole('button', { name: 'Save' })
    await expectTouchTarget(save)
    await expectFitsPhone(page, 'the Backups card with a new folder')
    await save.tap()
    await expect(toasts(page).filter({ hasText: 'Backup folder saved' })).toBeVisible()
    await expect(folder).toHaveValue(scratch.folder)
  } finally {
    scratch.remove()
  }
})
