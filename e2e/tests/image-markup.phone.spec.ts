import type { CDPSession } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import {
  attachImage,
  canvasPoint,
  makeImage,
  markupDialog,
  openMarkupTask,
  pngSize,
  sentFile,
} from './support/image-markup.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

/** A phone screenshot's shape at a size the test can encode quickly. */
const SIZE = { width: 390, height: 844 }

/** One finger down at `from`, slid to `to` and lifted. */
async function drag(cdp: CDPSession, from: { x: number; y: number }, to: { x: number; y: number }) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
  for (let step = 1; step <= 6; step++) {
    const point = { x: from.x + ((to.x - from.x) * step) / 6, y: from.y + ((to.y - from.y) * step) / 6 }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test('a finger drops a pin and draws a box, and the marked-up image goes out at the same size', async ({ page }) => {
  const id = await openMarkupTask(page)
  const original = await makeImage(page, SIZE, 'image/png')
  await attachImage(page, { name: 'screen.png', mimeType: 'image/png', buffer: original }, true)
  const reply = page.getByRole('combobox', { name: 'Reply' })
  await expect(reply).toHaveValue('[screen.png]')

  const open = page.getByRole('button', { name: 'Mark up screen.png' })
  await expectTouchTarget(open, 'Mark up')
  await open.tap()
  const { dialog, canvas } = markupDialog(page, 'screen.png')
  await expect(canvas).toBeVisible()
  await expectFitsPhone(page, 'markup dialog')
  const viewport = page.viewportSize()
  const shown = await canvas.boundingBox()
  expect((shown?.y ?? 0) + (shown?.height ?? 0), 'the whole image fits the screen').toBeLessThanOrEqual(
    viewport?.height ?? 0,
  )
  for (const name of ['Pin', 'Box', 'Pen', 'Undo', 'Clear', 'Cancel', 'Done']) {
    await expectTouchTarget(dialog.getByRole('button', { name, exact: true }), name)
  }

  const cdp = await page.context().newCDPSession(page)
  const scrolled = async () => page.evaluate(() => window.scrollY)
  const before = await scrolled()
  const pin = await canvasPoint(canvas, 0.3, 0.3)
  await drag(cdp, pin, pin)
  await dialog.getByRole('button', { name: 'Box' }).tap()
  await drag(cdp, await canvasPoint(canvas, 0.2, 0.5), await canvasPoint(canvas, 0.8, 0.7))
  expect(await scrolled(), 'drawing never scrolls the page').toBe(before)
  await cdp.detach()
  await expect(dialog.getByRole('button', { name: 'Undo' })).toBeEnabled()

  await dialog.getByRole('button', { name: 'Done' }).tap()
  await expect(dialog).toBeHidden()
  await expect(reply, 'Done types nothing into the message').toHaveValue('[screen.png]')
  await page.getByRole('button', { name: 'Send', exact: true }).tap()
  const file = await sentFile(page, id)
  expect(file.bytes.equals(original), 'the marked-up image differs from the original').toBe(false)
  expect(pngSize(file.bytes)).toEqual(SIZE)
})
