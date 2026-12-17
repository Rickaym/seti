import fs from 'node:fs'
import path from 'node:path'
import type { SetiPlugin } from '@seti/shared'
import { paths, PLUGIN } from './support/env.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { settingsPageButton } from './support/frame.js'

test('adding a default plugin shows up in the audit log and filters by area', async ({ page, request }) => {
  const folder = path.join(paths.home, '.local', 'share', unique('audited-plugin'))
  fs.cpSync(paths.plugin, folder, { recursive: true })
  await page.goto('/#settings/plugins')
  await page.getByRole('main').getByRole('button', { name: 'Add local plugin' }).click()
  const add = page.getByRole('dialog', { name: 'Add local plugin' })
  await add.getByLabel('Plugin folder').fill(folder)
  await add.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(add).toBeHidden()

  await settingsPageButton(page, 'Audit log').click()
  await expect(page).toHaveURL(/#settings\/audit$/)
  const main = page.getByRole('main')
  await expect(main.getByRole('status', { name: 'Audit chain intact' })).toHaveText('Chain intact')
  await expect(main).toContainText('Kept for 365 days.')
  const added = main.getByRole('row').filter({ hasText: `Added Seti default plugin ${PLUGIN.name} (${folder})` })
  await expect(added).toContainText('plugin.default_added')
  await expect(added).toContainText('user')
  await expect(added.getByRole('link', { name: 'Plugins' })).toHaveAttribute('href', '#settings/plugins')

  await main.getByRole('combobox', { name: 'Area' }).click()
  await page.getByRole('option', { name: 'Plugins' }).click()
  await expect(page).toHaveURL(/#settings\/audit\/plugin$/)
  await expect(added).toBeVisible()
  await expect(main.locator('tr[data-kind="system.started"]')).toHaveCount(0)
  const kinds = await main.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-kind')))
  expect(kinds.every((kind) => kind?.startsWith('plugin.') === true)).toBe(true)

  await main.getByRole('combobox', { name: 'Area' }).click()
  await page.getByRole('option', { name: 'Agents' }).click()
  await expect(added).toBeHidden()

  await main.getByRole('combobox', { name: 'Area' }).click()
  await page.getByRole('option', { name: 'All areas' }).click()
  await expect(page).toHaveURL(/#settings\/audit$/)
  await main.getByLabel('Search audit log').fill(folder)
  await expect(added).toBeVisible()
  await expect(main.locator('tbody tr')).toHaveCount(1)

  const plugin = (await apiData<SetiPlugin[]>(request, '/plugins/defaults')).find((p) => p.path === folder)
  expect(plugin).toBeDefined()
  if (plugin) {
    expect((await request.delete(`/api/plugins/defaults/${plugin.id}`)).ok()).toBe(true)
  }
})
