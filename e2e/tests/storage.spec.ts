import fs from 'node:fs'
import path from 'node:path'
import type { StorageOverview } from '@seti/shared'
import { USER_HEADERS } from './support/env.js'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { pickOption } from './support/select.js'
import {
  seedOrphans,
  seedPlainOrphans,
  seedRootedAgent,
  seedRootOrphan,
  seedStorageAgent,
  showRunningRemoval,
} from './support/storage.js'

test('Clean shows what it frees and removes only the rebuildable folder', async ({ page }) => {
  const title = unique('Storage clean')
  const { dir } = await seedStorageAgent(title)
  await page.goto('/#settings/storage')
  const agents = page.getByRole('main').getByRole('list', { name: 'Agents by size' })
  await agents.getByRole('button', { name: `Clean ${title}` }).click()

  const dialog = page.getByRole('dialog', { name: `Clean ${title}` })
  const folders = dialog.getByRole('list', { name: 'Folders to remove' })
  await expect(folders.getByRole('listitem')).toHaveText([/node_modules\s*6 KB/])
  await expect(dialog).toContainText('freeing 6 KB')
  await dialog.getByRole('button', { name: 'Clean', exact: true }).click()

  await expect(toasts(page).filter({ hasText: `Freed 6 KB from ${title}` })).toBeVisible()
  expect(fs.existsSync(path.join(dir, 'node_modules'))).toBe(false)
  expect(fs.readFileSync(path.join(dir, 'src', 'main.ts'), 'utf8')).toContain('answer')
})

test('a removal that ends before the page reads Storage again still says it is done', async ({ page, request }) => {
  const [dir = ''] = seedPlainOrphans(unique('quick'), 1)
  const finished = async () => {
    const read = await request.get('/api/storage', { headers: USER_HEADERS })
    return ((await read.json()) as { data: StorageOverview }).data.removal?.finished_at ?? null
  }
  await page.route('**/api/storage/orphans/remove', async (route) => {
    const answer = await route.fetch()
    await expect.poll(finished).not.toBeNull()
    await route.fulfill({ response: answer })
  })
  await page.goto('/#settings/storage')
  const orphans = page.getByRole('main').getByRole('region', { name: 'Orphans' })
  await orphans.getByRole('checkbox', { name: `Remove ${dir}` }).click()
  await orphans.getByRole('button', { name: 'Remove 1' }).click()
  await page.getByRole('dialog', { name: 'Remove orphans' }).getByRole('button', { name: 'Remove' }).click()

  await expect(toasts(page).filter({ hasText: 'Removed 1 orphan' })).toBeVisible()
  await expect(orphans.getByRole('listitem').filter({ hasText: dir })).toHaveCount(0)
})

test('Orphans lists folders no agent owns, removes them and keeps unsaved work', async ({ page }) => {
  const { plain, dirty } = seedOrphans(unique('orphan'))
  await page.goto('/#settings/storage')
  const orphans = page.getByRole('main').getByRole('region', { name: 'Orphans' })
  const kept = orphans.getByRole('checkbox', { name: `Remove ${dirty}` })
  await expect(orphans.getByRole('listitem').filter({ hasText: dirty })).toContainText('has uncommitted changes')
  await expect(kept).toBeDisabled()

  await orphans.getByRole('checkbox', { name: `Remove ${plain}` }).click()
  await orphans.getByRole('button', { name: 'Remove 1' }).click()
  await page.getByRole('dialog', { name: 'Remove orphans' }).getByRole('button', { name: 'Remove' }).click()

  await expect(toasts(page).filter({ hasText: 'Removed 1 orphan' })).toBeVisible()
  expect(fs.existsSync(plain)).toBe(false)
  expect(fs.existsSync(path.join(dirty, 'README.md'))).toBe(true)
  await expect(orphans.getByRole('listitem').filter({ hasText: plain })).toHaveCount(0)
})

test('Orphans removes a large choice in one request and shows sizes or that they are not measured', async ({
  page,
}) => {
  const dirs = seedPlainOrphans(unique('batch'), 12)
  const posts: string[] = []
  page.on('request', (sent) => {
    if (sent.method() === 'POST' && sent.url().endsWith('/api/storage/orphans/remove')) {
      posts.push(sent.url())
    }
  })
  await page.goto('/#settings/storage')
  const orphans = page.getByRole('main').getByRole('region', { name: 'Orphans' })
  for (const dir of dirs) {
    const row = orphans.getByRole('listitem').filter({ hasText: dir })
    await expect(row).toContainText(/KB|Not measured/)
    await expect(row).not.toContainText('Measuring')
    await orphans.getByRole('checkbox', { name: `Remove ${dir}` }).click()
  }
  await orphans.getByRole('button', { name: 'Remove 12' }).click()
  await page.getByRole('dialog', { name: 'Remove orphans' }).getByRole('button', { name: 'Remove' }).click()

  await expect(orphans.getByRole('listitem').filter({ hasText: dirs[0] ?? '' })).toHaveCount(0)
  await expect(toasts(page).filter({ hasText: 'Removed 12 orphans' })).toBeVisible()
  expect(dirs.filter((dir) => fs.existsSync(dir))).toEqual([])
  expect(posts).toHaveLength(1)
  await expect(orphans.getByRole('button', { name: 'Remove 0' })).toBeDisabled()
})

test('a removal shows one progress line that survives a reload and leaves its rows out', async ({ page }) => {
  const [going = '', staying = ''] = seedPlainOrphans(unique('progress'), 2)
  await page.goto('/#settings/storage')
  const orphans = page.getByRole('main').getByRole('region', { name: 'Orphans' })
  await expect(orphans.getByRole('listitem').filter({ hasText: staying })).toBeVisible()
  const release = await showRunningRemoval(page, [going])

  await page.reload()
  const line = orphans.getByRole('status')
  await expect(line).toHaveText('Removing 136: 80 done, 4.0 GB freed')
  await expect(orphans.getByRole('listitem').filter({ hasText: going })).toHaveCount(0)
  await expect(orphans.getByRole('listitem').filter({ hasText: staying })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('removal-progress.png') })

  await page.goto('/#settings/ea')
  await page.goto('/#settings/storage')
  await expect(line).toHaveText('Removing 136: 80 done, 4.0 GB freed')

  await release()
  await expect(line).toHaveCount(0)
  await expect(orphans.getByRole('listitem').filter({ hasText: going })).toBeVisible()
})

test('the automatic clean starts off and turns on with a choice of idle days', async ({ page }) => {
  await page.goto('/#settings/storage')
  const card = page.getByRole('main').getByRole('region', { name: 'Automatic clean' })
  const toggle = card.getByRole('switch', { name: 'Automatic clean' })
  await expect(toggle).not.toBeChecked()
  await pickOption(card.getByRole('combobox', { name: 'Idle days' }), '30 days')
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(card.getByRole('combobox', { name: 'Idle days' })).toHaveText('30 days')
  await toggle.click()
  await expect(toggle).not.toBeChecked()
})

test('an agent with a root is one row with its split, marked over the soft quota', async ({ page }) => {
  const title = unique('Rooted agent')
  await seedRootedAgent(title)
  await page.goto('/#settings/storage')
  const agents = page.getByRole('main').getByRole('list', { name: 'Agents by size' })
  const row = agents.getByRole('listitem').filter({ hasText: title })
  await expect(row).toContainText(/26\.0 GB rebuildable, \d+ K?B to keep/)
  const mark = row.getByText('Over 25.0 GB')
  await mark.hover()
  await expect(page.getByRole('tooltip')).toContainText('Biggest: rw/home/.cache 26.0 GB, rw/work/widget')
})

test('an agent in the older layout is marked, its hint saying when it moves into a root', async ({ page }) => {
  const title = unique('Older layout')
  await seedStorageAgent(title)
  await page.goto('/#settings/storage')
  const agents = page.getByRole('main').getByRole('list', { name: 'Agents by size' })
  const mark = agents.getByRole('listitem').filter({ hasText: title }).getByText('Old layout')
  await mark.hover()
  await expect(page.getByRole('tooltip')).toContainText(
    'Moves into a root of its own at a nightly sweep, not yet: it was active in the last day',
  )
})

test('a folder in the agents root that no agent id names is an orphan, and goes', async ({ page }) => {
  const stray = seedRootOrphan(unique('deleted'))
  await page.goto('/#settings/storage')
  const orphans = page.getByRole('main').getByRole('region', { name: 'Orphans' })
  await orphans.getByRole('checkbox', { name: `Remove ${stray}` }).click()
  await orphans.getByRole('button', { name: 'Remove 1' }).click()
  await page.getByRole('dialog', { name: 'Remove orphans' }).getByRole('button', { name: 'Remove' }).click()
  await expect(toasts(page).filter({ hasText: 'Removed 1 orphan' })).toBeVisible()
  expect(fs.existsSync(stray)).toBe(false)
})
