import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('on a phone a nearly full disk turns Health red and its row opens Storage', async ({ page }) => {
  await serveDiskHealth(page, diskHealth('failure'))
  await page.goto('/#agents')

  const health = page.getByRole('contentinfo').getByRole('button', { name: /^Health:/ })
  await expect(health).toHaveAttribute('data-tone', 'danger')
  await health.tap()
  const sheet = page.getByRole('dialog', { name: 'Health' })
  await sheet.getByRole('button', { name: 'Disk nearly full' }).tap()
  await expect(page).toHaveURL(/#settings\/storage$/)

  const disks = page.getByRole('main').getByRole('region', { name: 'Disks' })
  await expect(disks).toContainText('20.0 GB free of 500.0 GB (4%)')
  await expect(disks).toContainText('Losing about 14 GB a day; full in about 1 day')
  await expect(disks).toContainText('Paused while a disk is nearly full')
  await expectFitsPhone(page, 'the Storage page with a nearly full disk')
})

test('on a phone a filling disk turns Health amber', async ({ page }) => {
  await serveDiskHealth(page, diskHealth('warning'))
  await page.goto('/#agents')
  await expect(page.getByRole('contentinfo').getByRole('button', { name: /^Health:/ })).toHaveAttribute(
    'data-tone',
    'warning',
  )
})
