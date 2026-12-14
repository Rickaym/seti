import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { SAME_DISK_REASON, type BackupHealth, type BackupRun, type SystemInfo } from '@seti/shared'

const HOUR_MS = 60 * 60 * 1000

const run = (hoursAgo: number, change: Partial<BackupRun> = {}): BackupRun => ({
  at: new Date(Date.now() - hoursAgo * HOUR_MS).toISOString(),
  ok: true,
  folder: '/home/u/.seti/backups',
  file: 'seti-20261212T090000Z.pgdump.enc',
  bytes: 48 * 1024 * 1024,
  reason: null,
  ...change,
})

const base = (change: Partial<BackupHealth>): BackupHealth => ({
  level: 'ok',
  folder: '/home/u/.seti/backups',
  interval_hours: 24,
  last_good: run(3),
  last_run: run(3),
  same_disk: false,
  reasons: [],
  alarm: false,
  ...change,
})

/** A good backup three hours old on another disk. */
export const GOOD_BACKUP = base({ folder: '/mnt/backup/seti', last_good: run(3, { folder: '/mnt/backup/seti' }) })

/** A fresh install inside its first interval. */
export const WAITING_BACKUP = base({ level: 'waiting', last_good: null, last_run: null, same_disk: true })

/** The last run failed, and the folder shares the database's disk. */
export const FAILED_BACKUP = base({
  level: 'warning',
  last_good: run(30),
  last_run: run(1, { ok: false, file: null, bytes: null, reason: 'ENOSPC: no space left on device, write' }),
  same_disk: true,
  reasons: ['The last backup failed: ENOSPC: no space left on device, write', SAME_DISK_REASON],
  alarm: true,
})

/** A good backup three hours old whose folder shares the database's disk: advice, not an alarm. */
export const SAME_DISK_BACKUP = base({ level: 'warning', same_disk: true, reasons: [SAME_DISK_REASON] })

/** Answers the system read with the real data and the given backup line. */
export async function serveBackupHealth(page: Page, health: BackupHealth): Promise<void> {
  await page.route('**/api/system', async (route) => {
    const real = (await (await route.fetch()).json()) as { data: SystemInfo }
    await route.fulfill({ json: { ...real, data: { ...real.data, backup: health } } })
  })
}

/** A folder of the test's own for the server to take as its backup folder. */
export function scratchBackupFolder(): { folder: string; remove: () => void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-e2e-backup-'))
  return {
    folder: path.join(root, 'seti'),
    remove: () => {
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
}
