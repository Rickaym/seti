import { expect, test } from './support/fixtures.js'
import { cleanUpMod, installModPackage, writeUpdatingMod } from './support/mod-packages.js'
import { edgesAtRest, expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

const ID = 'pocketdiff'

test.afterEach(async ({ request }) => {
  await cleanUpMod(request, ID)
})

test("the phone reads an update's files and opens their diff full screen, scrolling long lines inside it", async ({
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
  const files = pending.getByRole('list', { name: 'Files the update changes' })
  const logic = files.getByRole('listitem', { name: 'logic.js' })
  await expect(logic).toBeVisible()
  await expect(pending.getByRole('region', { name: 'Changelog', exact: true })).toContainText('Only a small fix.')
  await expectFitsPhone(page, "an update's files")
  const view = logic.getByRole('button', { name: 'View diff' })
  await expectTouchTarget(view, 'View diff')

  await view.click()
  const dialog = page.getByRole('dialog', { name: 'Pocketdiff 1.1.0' })
  await expect(dialog.getByRole('region', { name: 'Diff' })).toContainText('banner: ')
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  expect(await edgesAtRest(page, dialog)).toEqual({ top: 0, bottom: viewport.height, height: viewport.height })
  const box = (await dialog.boundingBox()) ?? { x: -1, width: 0 }
  expect([Math.round(box.x), Math.round(box.width)]).toEqual([0, viewport.width])
  const diff = dialog.getByRole('region', { name: 'Diff' })
  expect(await diff.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await expectFitsPhone(page, 'the diff, full screen')
  const panel = dialog.getByRole('tab', { name: 'views/panel.html' })
  await expectTouchTarget(panel, 'a file tab')
  await panel.click()
  await expect(dialog.getByRole('region', { name: 'Diff' })).toContainText('<p>A new panel</p>')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
})
