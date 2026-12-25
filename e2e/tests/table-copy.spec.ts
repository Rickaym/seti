import { expect, test, toasts, unique } from './support/fixtures.js'
import { boxOf, clipboardFlavours, seedTableReply, SELECTED_TSV, TABLE_TSV, tableBlock } from './support/table-copy.js'

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
})

test('Copy table puts the table on the clipboard as HTML and as tab-separated text', async ({ page }) => {
  const id = await seedTableReply(unique('Table copy'))
  await page.goto(`/#agents/${id}`)
  const block = tableBlock(page)
  const copy = block.getByRole('button', { name: 'Copy table' })
  await expect(block.locator('table')).toBeVisible()
  await expect(copy).toHaveCSS('opacity', '0')

  await block.hover()
  await expect(copy).toHaveCSS('opacity', '1')
  await copy.click()
  await expect(copy).toHaveAttribute('data-copied', '')
  await expect.poll(async () => (await clipboardFlavours(page)).text).toBe(TABLE_TSV)
  const { html } = await clipboardFlavours(page)
  expect(html).toContain('<thead><tr><th>Service</th><th>Owner</th><th>Requests</th><th>Notes</th></tr></thead>')
  expect(html).toContain('<td>api</td><td>team-core</td><td>1,204</td><td>see the runbook</td>')
  await expect(toasts(page)).toHaveCount(0)
  await expect(copy).not.toHaveAttribute('data-copied', '', { timeout: 3000 })
})

test('Copy table falls back to tab-separated text where the browser has no ClipboardItem', async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'ClipboardItem')
  })
  const id = await seedTableReply(unique('Table copy text'))
  await page.goto(`/#agents/${id}`)
  const block = tableBlock(page)
  await block.hover()
  const copy = block.getByRole('button', { name: 'Copy table' })
  await copy.click()
  await expect(copy).toHaveAttribute('data-copied', '')
  await expect.poll(async () => page.evaluate(async () => navigator.clipboard.readText())).toBe(TABLE_TSV)
})

test('dragging across the cells and copying gives one line per row with tabs between cells', async ({ page }) => {
  const id = await seedTableReply(unique('Table select'))
  await page.goto(`/#agents/${id}`)
  const table = tableBlock(page).locator('table')
  const from = await boxOf(table.getByRole('columnheader', { name: 'Service' }))
  const to = await boxOf(table.getByRole('cell', { name: 'quiet week' }))
  await page.mouse.move(from.x + 3, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width - 3, to.y + to.height / 2, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.press('ControlOrMeta+C')
  const copied = await page.evaluate(async () => navigator.clipboard.readText())
  expect(copied.trim()).toBe(SELECTED_TSV)
})
