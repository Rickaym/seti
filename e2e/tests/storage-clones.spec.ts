import fs from 'node:fs'
import path from 'node:path'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { seedAgentClone, seedStorageAgent } from './support/storage.js'

test('a clone the agent made is listed with it, not as an orphan, and its Clean empties it', async ({ page }) => {
  const title = unique('Clone owner')
  const { id } = await seedStorageAgent(title)
  const clone = await seedAgentClone(id, unique('clone'))
  await page.goto('/#settings/storage')
  const main = page.getByRole('main')
  const agents = main.getByRole('list', { name: 'Agents by size' })
  await expect(agents.getByRole('listitem').filter({ hasText: title })).toContainText('1 clone')
  await expect(
    main.getByRole('region', { name: 'Orphans' }).getByRole('listitem').filter({ hasText: clone }),
  ).toHaveCount(0)

  await agents.getByRole('button', { name: `Clean ${title}` }).click()
  const dialog = page.getByRole('dialog', { name: `Clean ${title}` })
  const folders = dialog.getByRole('list', { name: 'Folders to remove' })
  await expect(folders.getByRole('listitem').filter({ hasText: path.join(clone, 'node_modules') })).toContainText(
    '6 KB',
  )
  await dialog.getByRole('button', { name: 'Clean', exact: true }).click()

  await expect(toasts(page).filter({ hasText: `Freed 12 KB from ${title}` })).toBeVisible()
  expect(fs.existsSync(path.join(clone, 'node_modules'))).toBe(false)
  expect(fs.readFileSync(path.join(clone, 'src', 'index.ts'), 'utf8')).toContain('clone')
})
