import { expect, test, unique } from './support/fixtures.js'
import {
  boxOf,
  clipboardFlavours,
  copySelectedTable,
  seedTableReply,
  SELECTED_TSV,
  TABLE_TSV,
  tableBlock,
} from './support/table-copy.js'

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
})

test('a tap on Copy table beside the table copies it as HTML and tab-separated text', async ({ page }) => {
  const id = await seedTableReply(unique('Phone table copy'))
  await page.goto(`/#agents/${id}`)
  const block = tableBlock(page)
  const copy = block.getByRole('button', { name: 'Copy table' })
  await expect(copy).toBeVisible()
  await expect(copy).toHaveCSS('opacity', '1')

  const button = await boxOf(copy)
  const table = await boxOf(block.locator('table'))
  const box = await boxOf(block)
  const pane = await boxOf(page.getByRole('region', { name: 'Transcript' }))
  expect(Math.min(button.width, button.height), 'a touch-sized target').toBeGreaterThanOrEqual(44)
  expect(button.x, 'the button sits beside the table, not over its cells').toBeGreaterThanOrEqual(
    table.x + table.width - 1,
  )
  expect(box.x + box.width, 'the box stays inside the transcript').toBeLessThanOrEqual(pane.x + pane.width + 1)

  await page.touchscreen.tap(button.x + button.width / 2, button.y + button.height / 2)
  await expect(copy).toHaveAttribute('data-copied', '')
  await expect.poll(async () => (await clipboardFlavours(page)).text).toBe(TABLE_TSV)
  expect((await clipboardFlavours(page)).html).toContain('<th>Service</th>')
})

test('a selection of the table copies one line per row with tabs between cells', async ({ page }) => {
  const id = await seedTableReply(unique('Phone table select'))
  await page.goto(`/#agents/${id}`)
  const block = tableBlock(page)
  await expect(block.locator('table')).toBeVisible()
  await copySelectedTable(page, block)
  await expect.poll(async () => (await clipboardFlavours(page)).text.trim()).toBe(SELECTED_TSV)
})
