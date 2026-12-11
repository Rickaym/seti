import { seedCalmAgents } from './support/calm-agents.js'
import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import { healthButton, healthSheet, needsYouItem } from './support/frame.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.use({ layout: 'calm' })

test('on a phone the strip ends with the needs you count and the dot, which opens Status with the warning', async ({
  page,
}) => {
  await seedCalmAgents()
  await serveDiskHealth(page, diskHealth('failure'))
  await page.goto('/')
  await expect(needsYouItem(page)).toBeVisible()
  await expect(healthButton(page)).toHaveAttribute('data-tone', 'danger')

  await healthButton(page).click()
  const sheet = healthSheet(page)
  await expect(sheet.getByLabel(/^Claude account/)).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Disk nearly full' })).toBeVisible()
  await expectFitsPhone(page, 'Status on a phone')
  await sheet.getByRole('button', { name: 'Disk nearly full' }).click()
  await expect(page).toHaveURL(/#settings\/storage$/)
  await expect(sheet).toHaveCount(0)
})
