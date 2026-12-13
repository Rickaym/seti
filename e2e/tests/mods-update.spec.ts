import type { ModList } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { cleanUpMod, installModPackage, writeUpdatingMod } from './support/mod-packages.js'

const ID = 'differ'

test.afterEach(async ({ request }) => {
  await cleanUpMod(request, ID)
})

test("an update's card lists the files it changes, opens each diff, and shows the author's changelog", async ({
  page,
  request,
}) => {
  const folder = writeUpdatingMod(ID)
  await installModPackage(request, ID, folder)
  writeUpdatingMod(ID, folder)
  await page.goto(`/#settings/mods/${ID}/versions`)
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Check' }).click()
  const pending = main.getByRole('region', { name: 'Pending update' })
  await expect(pending).toContainText('1.1.0 asks for more and waits for you.')

  const files = pending.getByRole('list', { name: 'Files the update changes' })
  await expect(files.getByRole('listitem', { name: 'logic.js' })).toContainText('35 B to ')
  await expect(files.getByRole('listitem', { name: 'views/panel.html' })).toContainText('new, 19 B')
  await expect(files.getByRole('listitem', { name: 'LICENSE' })).toContainText('removed, was 12 B')
  await expect(files.getByRole('listitem', { name: 'CHANGELOG.md' })).toContainText('new')

  const changelog = pending.getByRole('region', { name: 'Changelog', exact: true })
  await expect(changelog).toContainText("The changelog, in the author's words. Seti has not checked it")
  await expect(changelog.locator('strong')).toHaveText('small')

  await files.getByRole('listitem', { name: 'logic.js' }).getByRole('button', { name: 'View diff' }).click()
  const dialog = page.getByRole('dialog', { name: 'Differ 1.1.0' })
  const tabs = dialog.getByRole('tablist', { name: 'Changed files' })
  await expect(tabs.getByRole('tab', { name: 'logic.js' })).toHaveAttribute('aria-selected', 'true')
  const diff = dialog.getByRole('region', { name: 'Diff' })
  await expect(diff).toContainText('// admin only<U+202E>')
  await expect(dialog).toContainText('This file has 1 hidden or direction-changing character, shown as <U+...>.')
  expect(await diff.evaluate((el) => el.textContent.includes('\u202E'))).toBe(false)

  await tabs.getByRole('tab', { name: 'views/panel.html' }).click()
  await expect(dialog.getByRole('region', { name: 'Diff' })).toContainText('<p>A new panel</p>')
  expect(await dialog.locator('p:has-text("A new panel")').count()).toBe(0)
  await tabs.getByRole('tab', { name: 'LICENSE' }).click()
  await expect(dialog.getByRole('region', { name: 'Diff' })).toContainText('MIT License')
  await expect(dialog).toContainText('removed, was 12 B')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(pending.getByRole('button', { name: 'Update', exact: true })).toBeVisible()
})

test.describe('a newer version staged while the user reviews one', () => {
  test.use({ allowedHttpStatuses: [409], failureToasts: true })

  test('the open diff closes back to the newer version, and Update on a stale card runs nothing', async ({
    page,
    request,
  }) => {
    const check = async () => {
      expect((await request.post(`/api/mod-admin/mods/${ID}/update/check`, { data: {} })).status()).toBe(200)
    }
    const folder = writeUpdatingMod(ID)
    await installModPackage(request, ID, folder)
    writeUpdatingMod(ID, folder)
    await check()
    await page.goto(`/#settings/mods/${ID}/versions`)
    const main = page.getByRole('main')
    const pending = main.getByRole('region', { name: 'Pending update' })
    await expect(pending).toContainText('1.1.0 asks for more and waits for you.')
    const files = pending.getByRole('list', { name: 'Files the update changes' })
    await files.getByRole('listitem', { name: 'logic.js' }).getByRole('button', { name: 'View diff' }).click()
    const dialog = page.getByRole('dialog', { name: 'Differ 1.1.0' })
    await expect(dialog.getByRole('region', { name: 'Diff' })).toContainText('banner: ')

    writeUpdatingMod(ID, folder, '1.2.0')
    await check()
    await dialog.getByRole('tab', { name: 'views/panel.html' }).click()
    await expect(
      page.getByText('A newer version is waiting now; review it again before you decide').first(),
    ).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await expect(pending).toContainText('1.2.0 asks for more and waits for you.')

    writeUpdatingMod(ID, folder, '1.3.0')
    await check()
    await pending.getByRole('button', { name: 'Update', exact: true }).click()
    await expect(page.getByText('Seti did not update the mod')).toBeVisible()
    await expect(pending).toContainText('1.3.0 asks for more and waits for you.')
    const mods = await apiData<ModList>(request, '/mods')
    expect(mods.mods.find((mod) => mod.id === ID)).toMatchObject({ version: '1.0.0' })
  })
})
