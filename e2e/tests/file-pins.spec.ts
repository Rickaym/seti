import fs from 'node:fs'
import path from 'node:path'
import { seedCodeAgent } from './support/code-files.js'
import { listRow, pinnedGroup, pinnedRow, pinThroughApi } from './support/file-pins.js'
import { expect, test, toasts } from './support/fixtures.js'
import { filesPanel } from './support/viewer-files.js'

test.use({ allowedHttpStatuses: [409] })

test('a pinned file stays at the top of Files, follows its changes, and unpins from its header', async ({ page }) => {
  const { id, dir } = await seedCodeAgent()
  await page.goto(`/#agents/${id}`)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const panel = filesPanel(page)
  await expect(listRow(page, 'app.ts')).toBeVisible()
  await expect(pinnedGroup(page)).toHaveCount(0)

  await listRow(page, 'app.ts').hover()
  await listRow(page, 'app.ts').getByRole('button', { name: 'Pin' }).click()
  await expect(pinnedRow(page, 'app.ts')).toContainText('docs')
  await listRow(page, 'tool.py')
    .getByRole('button', { name: /tool\.py/ })
    .click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Pin' }).click()
  await expect(pinnedGroup(page).getByRole('listitem')).toHaveText([/app\.ts/, /tool\.py/])
  await expect(listRow(page, 'app.ts').getByRole('button', { name: 'Unpin' })).toHaveAttribute('aria-pressed', 'true')

  await page.reload()
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await expect(pinnedGroup(page).getByRole('listitem')).toHaveText([/app\.ts/, /tool\.py/])

  const changed = pinnedRow(page, 'app.ts').getByRole('img', { name: 'Changed since you last opened it' })
  await expect(changed).toHaveCount(0)
  const later = new Date(Date.now() + 120_000)
  fs.writeFileSync(path.join(dir, 'docs', 'app.ts'), 'export const changed = true\n')
  fs.utimesSync(path.join(dir, 'docs', 'app.ts'), later, later)
  await expect(changed).toBeVisible()

  await pinnedRow(page, 'app.ts')
    .getByRole('button', { name: /app\.ts/ })
    .click()
  await expect(panel.getByRole('region', { name: 'File docs/app.ts' })).toBeVisible()
  const header = panel.getByTestId('viewer-header')
  await header.getByRole('button', { name: 'Unpin' }).click()
  await expect(header.getByRole('button', { name: 'Pin' })).toHaveAttribute('aria-pressed', 'false')
  await panel.getByRole('button', { name: 'Back to the folder' }).click()
  await expect(pinnedGroup(page).getByRole('listitem')).toHaveText([/tool\.py/])
})

test('a pinned file that disappears shows as missing until unpinned, and pins open from the palette', async ({
  page,
  request,
}) => {
  const { id, dir } = await seedCodeAgent()
  await pinThroughApi(request, id, 'docs/data.json')
  await pinThroughApi(request, id, 'docs/tool.py')
  await page.goto(`/#agents/${id}`)

  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill('>Open data.json')
  await palette.getByRole('option', { name: /Open data\.json/ }).click()
  await expect(filesPanel(page).getByRole('region', { name: 'File docs/data.json' })).toBeVisible()
  await filesPanel(page).getByRole('button', { name: 'Back to the folder' }).click()

  fs.rmSync(path.join(dir, 'docs', 'tool.py'))
  await expect(pinnedRow(page, 'tool.py')).toContainText('missing')
  await expect(pinnedRow(page, 'tool.py').getByRole('button', { name: /tool\.py/ })).toHaveCount(0)
  await pinnedRow(page, 'tool.py').getByRole('button', { name: 'Unpin' }).click()
  await expect(pinnedGroup(page).getByRole('listitem')).toHaveText([/data\.json/])
})

test('Pinned says plainly when it is full', async ({ page, request }) => {
  const { id, dir } = await seedCodeAgent()
  for (let n = 0; n < 12; n++) {
    fs.writeFileSync(path.join(dir, `note-${String(n)}.md`), `${String(n)}\n`)
    await pinThroughApi(request, id, `note-${String(n)}.md`)
  }
  await page.goto(`/#agents/${id}`)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await expect(pinnedGroup(page)).toContainText('Pinned holds 12 files; unpin one to pin another.')
  await listRow(page, 'app.ts').hover()
  await listRow(page, 'app.ts').getByRole('button', { name: 'Pin' }).click()
  await expect(toasts(page)).toContainText('the most an agent keeps; unpin one first')
  await expect(pinnedGroup(page).getByRole('listitem')).toHaveCount(12)
})
