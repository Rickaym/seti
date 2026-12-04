import path from 'node:path'
import {
  AGENT_DRAWING,
  drawBoxAndText,
  drawing,
  drawingsSurface,
  elementCount,
  EXCALIDRAW_UNLOAD,
  ownDrawings,
  prompts,
  seedDrawingAgent,
  withOwnDrawings,
} from './support/drawings.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test.use({ allowedConsoleErrors: [EXCALIDRAW_UNLOAD] })

/** Excalidraw's own canvas controls, which draw themselves. */
const CANVAS_UI = ['.excalidraw']

test('on a phone, New drawing from Settings fills the screen, saves taps and comes back after a reload', async ({
  page,
  request,
}) => {
  await withOwnDrawings(request, async () => {
    await page.goto('/#settings')
    await page.getByRole('banner').getByRole('button', { name: 'Search' }).tap()
    const palette = page.getByRole('dialog', { name: 'Search Seti' })
    await palette.getByRole('combobox').fill('>new drawing')
    await palette.getByRole('option', { name: /^New drawing/ }).tap()
    await expect(elementCount(page)).toHaveText('0 elements')
    const box = await drawingsSurface(page).boundingBox()
    expect(box?.width).toBe(page.viewportSize()?.width)
    await expectFitsPhone(page, 'a new drawing', CANVAS_UI)
    await drawBoxAndText(page, 'Cache')
    const [card] = await ownDrawings.list(request)
    await expect.poll(async () => ownDrawings.text(request, card?.id ?? '')).toContain('"text": "Cache"')
    const back = drawingsSurface(page).getByRole('button', { name: 'All drawings' })
    await expectTouchTarget(back, 'All drawings', 'both')
    await back.tap()
    await expectFitsPhone(page, 'the list of drawings')

    await page.reload()
    await drawingsSurface(page).getByRole('button', { name: 'Open Drawing 1' }).tap()
    await expect(elementCount(page)).toHaveText('2 elements')
  })
})

test('on a phone, Send asks which agent when none is on screen', async ({ page, request }) => {
  const { id, dir } = await seedDrawingAgent()
  await withOwnDrawings(request, async () => {
    await ownDrawings.create(request, 'Arch', AGENT_DRAWING)
    await page.goto('/#settings')
    await page.getByRole('banner').getByRole('button', { name: 'Search' }).tap()
    const palette = page.getByRole('dialog', { name: 'Search Seti' })
    await palette.getByRole('combobox').fill('>drawings')
    await palette.getByRole('option', { name: /^Drawings/ }).tap()
    await drawingsSurface(page).getByRole('button', { name: 'Open Arch' }).tap()
    await drawing(page).getByRole('button', { name: 'Send to agent' }).tap()
    const picker = page.getByRole('dialog', { name: 'Which agent?' })
    await expectFitsPhone(page, 'the agent picker')
    await picker.getByRole('option', { name: new RegExp(path.basename(dir)) }).tap()
    await page.getByRole('dialog', { name: 'Send to Architecture' }).getByRole('button', { name: 'Send' }).tap()
    await expect.poll(async () => (await prompts(page, id)).length).toBe(1)
  })
})
