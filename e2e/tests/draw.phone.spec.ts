import path from 'node:path'
import type { Page } from '@playwright/test'
import {
  drawBoxAndText,
  EXCALIDRAW_UNLOAD,
  drawing,
  drawingsIn,
  drawn,
  elementCount,
  prompts,
  seedDrawingAgent,
  withDrawMod,
} from './support/drawings.js'
import { expect, test } from './support/fixtures.js'
import { tapMoreAction } from './support/phone-agent.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { filesPanel, openViewerFile } from './support/viewer-files.js'

/** Excalidraw's own canvas controls, which draw themselves. */
const CANVAS_UI = ['.excalidraw']

const openFiles = async (page: Page) => {
  await tapMoreAction(page, 'Files')
  await expect(filesPanel(page)).toBeVisible()
}

test.use({ allowedConsoleErrors: [EXCALIDRAW_UNLOAD] })

test('a drawing made from the palette on a phone saves taps and shows them after a reload', async ({
  page,
  request,
}) => {
  const { id, dir } = await seedDrawingAgent()
  await withDrawMod(request, async () => {
    await page.goto(`/#agents/${id}`)
    await tapMoreAction(page, 'Search Seti')
    const palette = page.getByRole('dialog', { name: 'Search Seti' })
    await palette.getByRole('combobox').fill('>new drawing')
    await palette.getByRole('option', { name: /^New drawing/ }).tap()
    await expect(elementCount(page)).toHaveText('0 elements')
    const [made] = drawingsIn(dir).filter((name) => name.startsWith('drawing-'))
    const file = path.join(dir, 'docs', made ?? '')
    await expectFitsPhone(page, 'a new drawing', CANVAS_UI)

    await drawBoxAndText(page, 'Cache')
    await expect.poll(() => drawn(file)).toEqual({ types: ['rectangle', 'text'], texts: ['Cache'] })

    await page.reload()
    await openFiles(page)
    await openViewerFile(page, made ?? '')
    await expect(drawing(page)).toBeVisible()
    await expect(elementCount(page)).toHaveText('2 elements')
  })
})

test("an agent's drawing fills the phone, and Send gives the agent its picture and path", async ({ page, request }) => {
  const { id } = await seedDrawingAgent()
  await withDrawMod(request, async () => {
    await page.goto(`/#agents/${id}`)
    await openFiles(page)
    await openViewerFile(page, 'arch.excalidraw')
    await expect(elementCount(page)).toHaveText('5 elements')
    const box = await drawing(page).boundingBox()
    expect(box?.width).toBe(page.viewportSize()?.width)
    await expectFitsPhone(page, 'a drawing in Files', CANVAS_UI)

    const send = drawing(page).getByRole('button', { name: 'Send to agent' })
    await expectTouchTarget(send, 'Send to agent', 'both')
    await send.tap()
    const dialog = page.getByRole('dialog', { name: 'Send drawing' })
    await dialog.getByRole('button', { name: 'Send' }).tap()
    await expect.poll(async () => (await prompts(page, id)).length).toBe(1)
    const [sent] = await prompts(page, id)
    expect(sent?.text).toBe(
      'My drawing `docs/arch.excalidraw` is attached as a picture: '.concat(sent?.attachments?.[0]?.reference ?? ''),
    )
    expect(sent?.attachments?.[0]).toMatchObject({ name: 'arch.png', kind: 'image' })

    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(drawing(page).locator('.excalidraw')).toHaveClass(/theme--dark/)
  })
})
