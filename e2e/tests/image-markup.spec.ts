import type { Locator, Page } from '@playwright/test'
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

const SIZE = { width: 640, height: 400 }

async function drawPinAndBox(page: Page, canvas: Locator, dialog: Locator) {
  await expect(dialog.getByRole('button', { name: 'Pin' })).toHaveAttribute('aria-pressed', 'true')
  const pin = await canvasPoint(canvas, 0.3, 0.4)
  await page.mouse.click(pin.x, pin.y)
  await dialog.getByRole('button', { name: 'Box' }).click()
  const from = await canvasPoint(canvas, 0.5, 0.5)
  const to = await canvasPoint(canvas, 0.8, 0.8)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 6 })
  await page.mouse.up()
}

test('a pin and a box drawn on an attached image go out in its place at the same size', async ({ page }) => {
  const id = await openMarkupTask(page)
  const original = await makeImage(page, SIZE, 'image/png')
  await attachImage(page, { name: 'screen.png', mimeType: 'image/png', buffer: original }, false)
  const reply = page.getByRole('combobox', { name: 'Reply' })
  await expect(reply).toHaveValue('[screen.png]')

  await page.getByRole('button', { name: 'Mark up screen.png' }).click()
  const { dialog, canvas } = markupDialog(page, 'screen.png')
  await expect(canvas).toBeVisible()
  await drawPinAndBox(page, canvas, dialog)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()

  await expect(reply, 'Done types nothing into the message').toHaveValue('[screen.png]')
  await reply.fill('1: wrong padding [screen.png]')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const file = await sentFile(page, id)
  expect(file.name).toBe('screen.png')
  expect(file.bytes.equals(original), 'the marked-up image differs from the original').toBe(false)
  expect(pngSize(file.bytes)).toEqual(SIZE)
})

test('a marked-up photo becomes a PNG of the same name, Undo takes a mark back and Cancel keeps the file', async ({
  page,
}) => {
  const id = await openMarkupTask(page)
  const original = await makeImage(page, SIZE, 'image/jpeg')
  await attachImage(page, { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: original }, false)
  const reply = page.getByRole('combobox', { name: 'Reply' })
  await expect(reply).toHaveValue('[photo.jpg]')
  const open = page.getByRole('button', { name: 'Mark up photo.jpg' })
  const { dialog, canvas } = markupDialog(page, 'photo.jpg')

  await open.click()
  await drawPinAndBox(page, canvas, dialog)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(reply).toHaveValue('[photo.jpg]')

  await open.click()
  const undo = dialog.getByRole('button', { name: 'Undo' })
  await expect(undo, 'a fresh dialog has nothing to take back').toBeDisabled()
  await drawPinAndBox(page, canvas, dialog)
  await undo.click()
  await expect(undo).toBeEnabled()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()

  await expect(reply, 'the draft names the PNG in place of the photo').toHaveValue('[photo.png]')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const file = await sentFile(page, id)
  expect(file.name).toBe('photo.png')
  expect(pngSize(file.bytes)).toEqual(SIZE)
})
