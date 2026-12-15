import fs from 'node:fs'
import type { BackupHealth } from '@seti/shared'
import {
  FAILED_BACKUP,
  GOOD_BACKUP,
  SAME_DISK_BACKUP,
  scratchBackupFolder,
  serveBackupHealth,
  WAITING_BACKUP,
} from './support/backup.js'
import { expect, test, toasts } from './support/fixtures.js'
import { reachStatusItem, statusBar, statusItemHint, statusTool } from './support/frame.js'
import { quietHealth } from './support/status-health.js'

test('a failed backup on the data disk warns in health with its reasons and opens Storage', async ({ page }) => {
  await quietHealth(page)
  await serveBackupHealth(page, FAILED_BACKUP)
  await page.goto('/#agents')
  await expect(statusTool(page)).toHaveAccessibleName('1 thing to check')

  const item = await reachStatusItem(page, /^Backup failed, last good 1d ago$/)
  await expect(item).toHaveAttribute('data-tone', 'warning')
  const hint = await statusItemHint(page, item)
  await expect(hint).toContainText('Last good backup 1d ago, 48 MB in /home/u/.seti/backups.')
  await expect(hint).toContainText('The last backup failed: ENOSPC: no space left on device, write.')
  await expect(hint).toContainText('same disk as the data')
  await item.click()
  await expect(page).toHaveURL(/#settings\/storage$/)

  const card = page.getByRole('main').getByRole('region', { name: 'Backups' })
  await expect(card.getByText('Check', { exact: true })).toBeVisible()
  await expect(card).toContainText('The backup folder is on the same disk as the data.')
})

test('a backup folder on the data disk is advice: the sidebar leaves it in Status, Storage lists it', async ({
  page,
}) => {
  await serveBackupHealth(page, GOOD_BACKUP)
  await page.goto('/#agents')
  await expect(statusBar(page).locator('[data-slot="usage-row"]')).toBeVisible()
  const quiet = await statusTool(page).count()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await serveBackupHealth(page, SAME_DISK_BACKUP)
  await page.reload()
  await expect(statusBar(page).locator('[data-slot="usage-row"]')).toBeVisible()
  await expect(statusBar(page).getByRole('button', { name: /^Backup/ })).toHaveCount(0)
  await expect(statusTool(page)).toHaveCount(quiet)

  const item = await reachStatusItem(page, /^Backup to check, last good 3h ago$/)
  await expect(item).toHaveAttribute('data-tone', 'default')
  await expect(await statusItemHint(page, item)).toContainText('same disk as the data')
  await item.click()
  const card = page.getByRole('main').getByRole('region', { name: 'Backups' })
  await expect(card).toContainText('The backup folder is on the same disk as the data.')
})

test('a recent good backup shows its age quietly, and a fresh install waits without a warning', async ({ page }) => {
  await serveBackupHealth(page, GOOD_BACKUP)
  await page.goto('/#agents')
  const good = await reachStatusItem(page, /^Backup, last good 3h ago$/)
  await expect(good).toHaveAttribute('data-tone', 'default')
  await expect(await statusItemHint(page, good)).toContainText('48 MB in /mnt/backup/seti')

  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await serveBackupHealth(page, WAITING_BACKUP)
  await page.reload()
  const waiting = await reachStatusItem(page, 'No backup yet')
  await expect(waiting).toHaveAttribute('data-tone', 'default')
  await expect(await statusItemHint(page, waiting)).toContainText('The first backup is due within 24 hours')
})

test('the backup folder is set on the Storage page and the next backups go there', async ({ page, request }) => {
  const scratch = scratchBackupFolder()
  try {
    await page.goto('/#settings/storage')
    const card = page.getByRole('main').getByRole('region', { name: 'Backups' })
    await expect(card.getByText('Off', { exact: true })).toBeVisible()
    await expect(card).toContainText('SETI_BACKUP_PUBLIC_KEY')
    const folder = card.getByRole('textbox', { name: 'Backup folder' })
    await folder.fill(scratch.folder)
    await card.getByRole('button', { name: 'Save' }).click()
    await expect(toasts(page).filter({ hasText: 'Backup folder saved' })).toBeVisible()
    await expect(folder).toHaveValue(scratch.folder)
    await expect(card.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(fs.statSync(scratch.folder).isDirectory()).toBe(true)
    const saved = (await (await request.get('/api/storage/backup')).json()) as { data: BackupHealth }
    expect(saved.data.folder).toBe(scratch.folder)
  } finally {
    scratch.remove()
  }
})

test.describe('a folder the server refuses', () => {
  test.use({ failureToasts: true, allowedHttpStatuses: [400] })

  test('a relative backup folder is refused with the reason, and the folder stays', async ({ page, request }) => {
    const before = (await (await request.get('/api/storage/backup')).json()) as { data: BackupHealth }
    await page.goto('/#settings/storage')
    const card = page.getByRole('main').getByRole('region', { name: 'Backups' })
    await card.getByRole('textbox', { name: 'Backup folder' }).fill('backups/seti')
    await card.getByRole('button', { name: 'Save' }).click()
    await expect(toasts(page).filter({ hasText: 'absolute path' })).toBeVisible()
    const after = (await (await request.get('/api/storage/backup')).json()) as { data: BackupHealth }
    expect(after.data.folder).toBe(before.data.folder)
  })
})
