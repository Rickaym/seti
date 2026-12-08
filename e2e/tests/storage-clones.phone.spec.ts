import fs from 'node:fs'
import path from 'node:path'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { seedAgentClone, seedStorageAgent } from './support/storage.js'

test("a phone shows the agent's clone on its row and cleans it by touch", async ({ page }) => {
  const title = unique('Phone clone')
  const { id } = await seedStorageAgent(title)
  const clone = await seedAgentClone(id, unique('phone-clone'))
  await page.goto('/#settings/storage')
  const main = page.getByRole('main')
  const agents = main.getByRole('list', { name: 'Agents by size' })
  await expect(agents.getByRole('listitem').filter({ hasText: title })).toContainText('1 clone')
  await expect(
    main.getByRole('region', { name: 'Orphans' }).getByRole('listitem').filter({ hasText: clone }),
  ).toHaveCount(0)
  await expectFitsPhone(page, 'the Storage page with a clone')

  await agents.getByRole('button', { name: `Clean ${title}` }).tap()
  const dialog = page.getByRole('dialog', { name: `Clean ${title}` })
  await expect(
    dialog
      .getByRole('list', { name: 'Folders to remove' })
      .getByRole('listitem')
      .filter({ hasText: path.join(clone, 'node_modules') }),
  ).toBeVisible()
  await expectFitsPhone(page, 'the Clean preview with a clone')
  await dialog.getByRole('button', { name: 'Clean', exact: true }).tap()
  await expect(toasts(page).filter({ hasText: `Freed 12 KB from ${title}` })).toBeVisible()
  expect(fs.existsSync(path.join(clone, 'node_modules'))).toBe(false)
})
