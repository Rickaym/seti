import type { Page } from '@playwright/test'
import { NO_DISK_FLOOR, type DiskHealth, type DiskLevel, type StorageOverview, type SystemInfo } from '@seti/shared'

const GB = 1024 ** 3

/** Disk health as the watch reports a disk filling at 14 GB a day, warning or nearly full. */
export function diskHealth(level: Exclude<DiskLevel, 'ok'>): DiskHealth {
  const free = (level === 'failure' ? 20 : 44) * GB
  return {
    level,
    checked_at: new Date().toISOString(),
    paused: level === 'failure' ? ['nightly dreams', 'EA search indexing'] : [],
    floor: NO_DISK_FLOOR,
    disks: [
      {
        path: '/srv/seti',
        holds: ['data', 'work'],
        total_bytes: 500 * GB,
        free_bytes: free,
        loss_per_day: 14 * GB,
        days_left: free / (14 * GB),
        level,
      },
      {
        path: '/var/lib/postgresql',
        holds: ['postgres'],
        total_bytes: 120 * GB,
        free_bytes: 70 * GB,
        loss_per_day: null,
        days_left: null,
        level: 'ok',
      },
    ],
  }
}

/** Answers the system and storage reads with the real data and the given disk health. */
export async function serveDiskHealth(page: Page, health: DiskHealth): Promise<void> {
  await page.route('**/api/system', async (route) => {
    const real = (await (await route.fetch()).json()) as { data: SystemInfo }
    await route.fulfill({ json: { ...real, data: { ...real.data, disk: health } } })
  })
  await page.route('**/api/storage', async (route) => {
    const real = (await (await route.fetch()).json()) as { data: StorageOverview }
    await route.fulfill({ json: { ...real, data: { ...real.data, health } } })
  })
}
