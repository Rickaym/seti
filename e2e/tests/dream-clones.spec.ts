import { seedCloneSweep } from './support/dream-clones.js'
import { expect, test, unique } from './support/fixtures.js'

test("the Dreams log says what the night's sweep did with each agent's finished clones, and Storage the week's total", async ({
  page,
}) => {
  const title = unique('Ticket cloner')
  const { night } = await seedCloneSweep(title)
  await page.goto('/#dreaming.dreams')
  const clones = page.getByRole('list', { name: `Clones of ${night}` })
  await expect(clones.getByRole('listitem').filter({ hasText: title })).toContainText(
    'removed 2 finished clones, 31 GB, not trashed since their work is on the remote; slimmed 1, 9 GB; kept 1: unsaved work',
  )
  await expect(clones.getByRole('listitem').filter({ hasText: 'Folders no agent owns' }).first()).toContainText(
    'removed 1 finished clone',
  )
  await expect(page.getByRole('region', { name: 'Results' })).toContainText('removed, ')
  await page.screenshot({ path: test.info().outputPath('dream-clones.png'), fullPage: true })

  await page.goto('/#settings/storage')
  await expect(page.getByRole('main')).toContainText(/Dreams removed [\d.]+ GB this week/)
  await page.screenshot({ path: test.info().outputPath('storage-dreams.png'), fullPage: true })
})
