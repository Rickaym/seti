import type { StorageOverview } from '@seti/shared'
import { USER_HEADERS } from './support/env.js'
import { expect, test, unique } from './support/fixtures.js'
import { seedNightlyClean } from './support/storage-nightly.js'
import { storageRow } from './support/storage.js'

test("Storage says what the nightly clean freed and kept, and each agent's switch leaves it out", async ({
  page,
  request,
}) => {
  const title = unique('Ticket cloner')
  const id = await seedNightlyClean(title)
  await page.goto('/#settings/storage')

  await expect(page.getByRole('region', { name: 'Totals' })).toContainText(/Nightly clean freed [\d.]+ GB this week/)
  const row = await storageRow(page, title)
  await expect(row).toContainText('nightly clean freed 40.0 GB this week')
  await expect(row).toContainText('kept 1 finished clone last night: unsaved work')
  const stale = row.locator('[aria-description^="Clones older than a week"]')
  await expect(stale).toHaveText('2 stale')
  await expect(stale).toHaveAttribute(
    'aria-description',
    /rw\/work\/plt-7\/widget \(uncommitted changes\), rw\/tmp\/spike/,
  )
  const card = page.getByRole('region', { name: 'Automatic clean' })
  await expect(card.getByRole('switch', { name: 'Nightly clean', exact: true })).toHaveAttribute(
    'aria-checked',
    'false',
  )

  const own = row.getByRole('switch', { name: `Nightly clean for ${title}` })
  await expect(own).toHaveAttribute('aria-checked', 'true')
  await own.click()
  await expect(own).toHaveAttribute('aria-checked', 'false')
  const read = await request.get('/api/storage', { headers: USER_HEADERS })
  const agent = ((await read.json()) as { data: StorageOverview }).data.agents.find((a) => a.task_id === id)
  expect(agent?.nightly_out).toBe('agent')
  await page.screenshot({ path: test.info().outputPath('storage-nightly.png'), fullPage: true })
  await own.click()
  await expect(own).toHaveAttribute('aria-checked', 'true')
})
