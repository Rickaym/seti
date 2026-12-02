import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'

test('a filling disk warns on the bar, says its trend on hover and opens Storage', async ({ page }) => {
  await serveDiskHealth(page, diskHealth('warning'))
  await page.goto('/#agents')

  const item = page.getByRole('contentinfo').getByRole('button', { name: 'Disk filling up' })
  await expect(item).toHaveAttribute('data-tone', 'warning')
  await expect(item).toHaveText('9%')
  await item.hover()
  await expect(page.getByRole('tooltip')).toContainText(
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

test('a nearly full disk fails on the bar and the Storage page lists the jobs it pauses', async ({ page }) => {
  await serveDiskHealth(page, diskHealth('failure'))
  await page.goto('/#settings/storage')

  const item = page.getByRole('contentinfo').getByRole('button', { name: 'Disk nearly full' })
  await expect(item).toHaveAttribute('data-tone', 'danger')
  await expect(item).toHaveText('4%')
  const disks = page.getByRole('main').getByRole('region', { name: 'Disks' })
  await expect(disks).toContainText('Losing about 14 GB a day; full in about 1 day')
  await expect(disks).toContainText('Paused while a disk is nearly full: nightly dreams, EA search indexing.')
})

test('a disk with room shows no item on the bar', async ({ page }) => {
  await serveDiskHealth(page, { ...diskHealth('warning'), level: 'ok', disks: [] })
  await page.goto('/#agents')
  await expect(page.getByRole('contentinfo').getByRole('button', { name: /^Disk/ })).toHaveCount(0)
})
