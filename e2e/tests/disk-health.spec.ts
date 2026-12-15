import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import { healthSheet, openStatus, reachStatusItem, statusItemHint } from './support/frame.js'

test('a filling disk warns in Status, says its trend and opens Storage', async ({ page }) => {
  await serveDiskHealth(page, diskHealth('warning'))
  await page.goto('/#agents')

  const item = await reachStatusItem(page, 'Disk filling up')
  await expect(item).toHaveAttribute('data-tone', 'warning')
  await expect(item).toContainText('9%')
  await expect(await statusItemHint(page, item)).toContainText(
    "Seti's data and the agents' work: 44.0 GB free, losing about 14 GB a day; full in about 3 days.",
  )
  await item.click()
  await expect(page).toHaveURL(/#settings\/storage$/)

  const disks = page.getByRole('main').getByRole('region', { name: 'Disks' })
  const data = disks.getByRole('listitem').filter({ hasText: "Seti's data and the agents' work" })
  await expect(data).toContainText('44.0 GB free of 500.0 GB (9%)')
  await expect(data).toContainText('Losing about 14 GB a day; full in about 3 days')
  await expect(data).toHaveAttribute('data-level', 'warning')
  const postgres = disks.getByRole('listitem').filter({ hasText: 'PostgreSQL' })
  await expect(postgres).toContainText('70.0 GB free of 120.0 GB (58%)')
  await expect(postgres).not.toContainText('Losing')
  await expect(disks).not.toContainText('Paused')
})

test('a nearly full disk fails in Status and the Storage page lists the jobs it pauses', async ({ page }) => {
  await serveDiskHealth(page, diskHealth('failure'))
  await page.goto('/#settings/storage')

  const item = await reachStatusItem(page, 'Disk nearly full')
  await expect(item).toHaveAttribute('data-tone', 'danger')
  await expect(item).toContainText('4%')
  const disks = page.getByRole('main').getByRole('region', { name: 'Disks' })
  await expect(disks).toContainText('Losing about 14 GB a day; full in about 1 day')
  await expect(disks).toContainText('Paused while a disk is nearly full: nightly dreams, EA search indexing.')
})

test('a disk with room shows no item in Status', async ({ page }) => {
  await serveDiskHealth(page, { ...diskHealth('warning'), level: 'ok', disks: [] })
  await page.goto('/#agents')
  await openStatus(page)
  await expect(healthSheet(page).getByRole('status', { name: 'API up' })).toBeVisible()
  await expect(healthSheet(page).getByRole('button', { name: /^Disk/ })).toHaveCount(0)
})
