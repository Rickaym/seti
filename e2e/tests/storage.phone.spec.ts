import fs from 'node:fs'
import path from 'node:path'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { holdDown, openHint } from './support/hint.js'
import { expectFitsPhone } from './support/phone-layout.js'
import {
  seedOrphans,
  seedPlainOrphans,
  seedRootedAgent,
  seedStorageAgent,
  showRunningRemoval,
} from './support/storage.js'

test('an agent with a root fits a phone as one row, its quota mark beside its name', async ({ page }) => {
  const title = unique('Phone root')
  await seedRootedAgent(title)
  await page.goto('/#settings/storage')
  const agents = page.getByRole('main').getByRole('list', { name: 'Agents by size' })
  const row = agents.getByRole('listitem').filter({ hasText: title })
  await expect(row).toContainText(/26\.0 GB rebuildable, \d+ K?B to keep/)
  await expect(row.getByText('Over 25.0 GB')).toBeVisible()
  await expect(row.getByRole('button', { name: `Clean ${title}` })).toBeVisible()
  await expectFitsPhone(page, 'the Storage page with a root over its quota')
})

test('an agent in the older layout fits a phone, its mark explained by a long press', async ({ page }) => {
  const title = unique('Phone older')
  await seedStorageAgent(title)
  await page.goto('/#settings/storage')
  const agents = page.getByRole('main').getByRole('list', { name: 'Agents by size' })
  const mark = agents.getByRole('listitem').filter({ hasText: title }).getByText('Old layout')
  await expect(mark).toBeVisible()
  await expectFitsPhone(page, 'the Storage page with an agent in the older layout')
  await mark.scrollIntoViewIfNeeded()
  await holdDown(page, mark)
  await expect(openHint(page)).toContainText('not yet: it was active in the last day')
})

test('Storage fits a phone: Clean an agent and remove an orphan by touch', async ({ page }) => {
  const title = unique('Phone clean')
  const { dir } = await seedStorageAgent(title)
  const { plain, dirty } = seedOrphans(unique('phone-orphan'))
  await page.goto('/#settings/storage')
  const main = page.getByRole('main')
  const clean = main.getByRole('list', { name: 'Agents by size' }).getByRole('button', { name: `Clean ${title}` })
  await expect(clean).toBeVisible()
  expect((await clean.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(32)
  await expect(
    main.getByRole('region', { name: 'Orphans' }).getByRole('listitem').filter({ hasText: dirty }),
  ).toContainText('has uncommitted changes')
  await expectFitsPhone(page, 'the Storage page')

  await clean.tap()
  const dialog = page.getByRole('dialog', { name: `Clean ${title}` })
  await expect(dialog.getByRole('list', { name: 'Folders to remove' })).toContainText('node_modules')
  await expectFitsPhone(page, 'the Clean preview')
  await dialog.getByRole('button', { name: 'Clean', exact: true }).tap()
  await expect(toasts(page).filter({ hasText: `Freed 6 KB from ${title}` })).toBeVisible()
  expect(fs.existsSync(path.join(dir, 'node_modules'))).toBe(false)

  const orphans = main.getByRole('region', { name: 'Orphans' })
  await expect(orphans.getByRole('listitem').filter({ hasText: plain })).toContainText(/KB|Not measured/)
  await orphans.getByRole('checkbox', { name: `Remove ${plain}` }).tap()
  await orphans.getByRole('button', { name: 'Remove 1' }).tap()
  await page.getByRole('dialog', { name: 'Remove orphans' }).getByRole('button', { name: 'Remove' }).tap()
  await expect(toasts(page).filter({ hasText: 'Removed 1 orphan' })).toBeVisible()
  expect(fs.existsSync(plain)).toBe(false)
  expect(fs.existsSync(dirty)).toBe(true)
})

test('a running removal shows its progress line on a phone, rows left out', async ({ page }) => {
  const [going = '', staying = ''] = seedPlainOrphans(unique('phone-progress'), 2)
  await showRunningRemoval(page, [going])
  await page.goto('/#settings/storage')
  const orphans = page.getByRole('main').getByRole('region', { name: 'Orphans' })
  const line = orphans.getByRole('status')
  await line.scrollIntoViewIfNeeded()
  await expect(line).toHaveText('Removing 136: 80 done, 4.0 GB freed')
  await expect(orphans.getByRole('listitem').filter({ hasText: staying })).toBeVisible()
  await expect(orphans.getByRole('listitem').filter({ hasText: going })).toHaveCount(0)
  await expectFitsPhone(page, 'the orphan removal line')
  await page.screenshot({ path: test.info().outputPath('removal-progress-phone.png') })

  await page.reload()
  await expect(line).toHaveText('Removing 136: 80 done, 4.0 GB freed')
})
