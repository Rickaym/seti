import fs from 'node:fs'
import path from 'node:path'
import {
  AGENT_DRAWING,
  EXCALIDRAW_UNLOAD,
  drawBoxAndText,
  drawing,
  drawingsIn,
  drawn,
  elementCount,
  openFiles,
  prompts,
  seedDrawingAgent,
  withDrawMod,
} from './support/drawings.js'
import { expect, test } from './support/fixtures.js'
import { filesPanel, openViewerFile } from './support/viewer-files.js'

test.use({ allowedConsoleErrors: [EXCALIDRAW_UNLOAD] })

test('New drawing makes a file under docs, saves what is drawn, and shows it again after a reload', async ({
  page,
  request,
}) => {
  const { id, dir } = await seedDrawingAgent()
  await withDrawMod(request, async () => {
    await page.goto(`/#agents/${id}`)
    await page.keyboard.press('Control+k')
    await page.keyboard.type('>New drawing')
    await page.getByRole('option', { name: /^New drawing/ }).click()
    await expect(elementCount(page)).toHaveText('0 elements')
    const [made] = drawingsIn(dir).filter((name) => name.startsWith('drawing-'))
    expect(made).toMatch(/^drawing-\d{4}-\d{2}-\d{2}-\d{4}\.excalidraw$/)
    const file = path.join(dir, 'docs', made ?? '')
    await expect(filesPanel(page).getByRole('region', { name: `File docs/${made ?? ''}` })).toBeVisible()

    await drawBoxAndText(page, 'Queue')
    await expect.poll(() => drawn(file)).toEqual({ types: ['rectangle', 'text'], texts: ['Queue'] })
    await expect(elementCount(page)).toHaveText('2 elements')

    await page.reload()
    await openFiles(page)
    await openViewerFile(page, made ?? '')
    await expect(drawing(page)).toBeVisible()
    await expect(elementCount(page)).toHaveText('2 elements')
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('seti.draw.')))).toEqual(
      [],
    )
  })
})

test("an agent's drawing opens from Files untouched, goes to the agent as a picture with its path, and follows the disk", async ({
  page,
  request,
}) => {
  const { id, dir } = await seedDrawingAgent()
  const file = path.join(dir, 'docs', 'arch.excalidraw')
  await withDrawMod(request, async () => {
    await page.goto(`/#agents/${id}`)
    await openFiles(page)
    await openViewerFile(page, 'arch.excalidraw')
    await expect(drawing(page)).toBeVisible()
    await expect(elementCount(page)).toHaveText('5 elements')
    expect(fs.readFileSync(file, 'utf8')).toBe(AGENT_DRAWING)

    await drawing(page).getByRole('button', { name: 'Send to agent' }).click()
    const dialog = page.getByRole('dialog', { name: 'Send drawing' })
    await dialog.getByRole('textbox', { name: 'Note' }).fill('Build the API side of this')
    await dialog.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByText('Sent the drawing')).toBeVisible()
    await expect.poll(async () => (await prompts(page, id)).length).toBe(1)
    const [sent] = await prompts(page, id)
    expect(sent?.text).toContain('Build the API side of this')
    expect(sent?.text).toContain('My drawing `docs/arch.excalidraw` is attached as a picture')
    const picture = sent?.attachments?.[0]
    expect(picture).toMatchObject({ name: 'arch.png', kind: 'image', mime: 'image/png', shown: true })
    expect(
      fs
        .readFileSync(picture?.path ?? '')
        .subarray(1, 4)
        .toString(),
    ).toBe('PNG')

    fs.writeFileSync(file, '{"type":"excalidraw","version":2,"elements":[]}\n')
    await expect(elementCount(page)).toHaveText('0 elements')
  })
})

test('the canvas follows Seti between light and dark', async ({ page, request }) => {
  const { id } = await seedDrawingAgent()
  await withDrawMod(request, async () => {
    await page.goto(`/#agents/${id}`)
    await openFiles(page)
    await openViewerFile(page, 'arch.excalidraw')
    const canvas = drawing(page).locator('.excalidraw')
    await expect(canvas).not.toHaveClass(/theme--dark/)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(canvas).toHaveClass(/theme--dark/)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(canvas).not.toHaveClass(/theme--dark/)
  })
})

test('Ctrl+Shift+D makes a drawing, Full screen fills the window, and Export downloads a PNG', async ({
  page,
  request,
}) => {
  const { id, dir } = await seedDrawingAgent()
  await withDrawMod(request, async () => {
    await page.goto(`/#agents/${id}`)
    await expect(page.getByRole('button', { name: 'Files', exact: true })).toBeVisible()
    // The chord binds once the mod's UI half has loaded; a press before that does nothing.
    await expect(async () => {
      await page.keyboard.press('Control+Shift+D')
      await expect(elementCount(page)).toHaveText('0 elements', { timeout: 5000 })
    }).toPass()
    expect(drawingsIn(dir)).toHaveLength(2)

    const full = drawing(page).getByRole('button', { name: 'Full screen' })
    await full.click()
    expect(await drawing(page).boundingBox()).toMatchObject({ x: 0, y: 0, width: 1440, height: 900 })
    await full.click()
    expect((await drawing(page).boundingBox())?.width).toBeLessThan(1440)

    await openViewerFile(page, 'arch.excalidraw')
    await drawing(page).getByRole('button', { name: 'Export' }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: 'PNG' }).click()
    expect((await download).suggestedFilename()).toBe('arch.png')
  })
})
