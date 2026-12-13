import { expect, test } from './support/fixtures.js'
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
