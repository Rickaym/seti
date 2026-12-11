import { seedCalmAgents } from './support/calm-agents.js'
import { diskHealth, serveDiskHealth } from './support/disk.js'
import { expect, test } from './support/fixtures.js'
import {
  agentsTabCount,
  appHeader,
  failureMark,
  healthButton,
  healthSheet,
  menu,
  menuButton,
  needsYouItem,
  statusBar,
} from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test.use({ layout: 'calm' })

test('on a phone the Agents tab counts needs you, and the rest is one block under More', async ({ page }) => {
  await seedCalmAgents()
  await serveDiskHealth(page, diskHealth('warning'))
  await page.goto('/')
  await expect(agentsTabCount(page)).toContainText(/\d/)
  await expect(needsYouItem(page)).toBeHidden()
  await expect(failureMark(page)).toHaveCount(0)
  await expect(appHeader(page).getByRole('button', { name: /^Claude account|missed$|^Away/ })).toHaveCount(0)

  await menuButton(page).tap()
  const block = menu(page).locator('[data-slot="status-section"]')
  await expect(block).toBeVisible()
  await expect(statusBar(page).getByRole('button', { name: /^Claude account/ })).toBeVisible()
  await expect(statusBar(page).getByRole('button', { name: 'Disk filling up' })).toBeVisible()
  await expect(statusBar(page).getByRole('group', { name: 'EA', exact: true })).toHaveCount(0)
  await expect(menu(page).getByRole('button', { name: /^EA/ }).first()).toBeVisible()
  await expectTouchTarget(healthButton(page), 'the health mark', 'both')
  await expectTouchTarget(statusBar(page).getByRole('button', { name: 'Disk filling up' }), 'a warning')
  await expectFitsPhone(page, 'More with the Status block')

  await healthButton(page).tap()
  const sheet = healthSheet(page)
  await expect(sheet.getByLabel(/^Claude account/)).toBeVisible()
  const storage = page.waitForResponse('**/api/storage')
  await sheet.getByRole('button', { name: 'Disk filling up' }).tap()
  await expect(page).toHaveURL(/#settings\/storage$/)
  await expect(sheet).toHaveCount(0)
  await storage
})

test('on a phone a real failure marks the strip, which opens Status with every item', async ({ page }) => {
  await seedCalmAgents()
  await serveDiskHealth(page, diskHealth('failure'))
  await page.goto('/')
  await expect(failureMark(page)).toHaveAttribute('data-tone', 'danger')
  await expectTouchTarget(failureMark(page), 'the failure mark', 'both')
  await failureMark(page).tap()
  const sheet = healthSheet(page)
  await expect(sheet.getByLabel(/^Claude account/)).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'EA', exact: true })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Disk nearly full' })).toBeVisible()
  await expectFitsPhone(page, 'Status on a phone')
  const storage = page.waitForResponse('**/api/storage')
  await sheet.getByRole('button', { name: 'Disk nearly full' }).tap()
  await expect(page).toHaveURL(/#settings\/storage$/)
  await expect(sheet).toHaveCount(0)
  await storage
})
