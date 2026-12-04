import fs from 'node:fs'
import path from 'node:path'
import {
  AGENT_DRAWING,
  drawReady,
  drawBoxAndText,
  drawing,
  drawingsSurface,
  elementCount,
  EXCALIDRAW_UNLOAD,
  openFiles,
  ownDrawings,
  prompts,
  seedDrawingAgent,
  withOwnDrawings,
} from './support/drawings.js'
import { expect, test } from './support/fixtures.js'
import { openViewerFile } from './support/viewer-files.js'

test.use({ allowedConsoleErrors: [EXCALIDRAW_UNLOAD] })

test('New drawing with no agent open makes a drawing of my own, which keeps its name after a reload', async ({
  page,
  request,
}) => {
  await withOwnDrawings(request, async () => {
    await page.goto('/#settings')
    await page.keyboard.press('Control+k')
    await page.keyboard.type('>New drawing')
    await page.getByRole('option', { name: /^New drawing/ }).click()
    const surface = drawingsSurface(page)
    await expect(elementCount(page)).toHaveText('0 elements')
    await drawBoxAndText(page, 'Queue')
    const [card] = await ownDrawings.list(request)
    expect(card?.name).toBe('Drawing 1')
    await expect.poll(async () => ownDrawings.text(request, card?.id ?? '')).toContain('"text": "Queue"')

    await surface.getByRole('button', { name: 'All drawings' }).click()
    const item = surface.getByRole('listitem', { name: 'Drawing 1' })
    await expect(item.locator('img')).toBeVisible()
    await expect(item).toContainText('Edited just now')
    await item.getByRole('button', { name: 'More for Drawing 1' }).click()
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    await item.getByRole('textbox', { name: 'Drawing name' }).fill('Payments')
    await page.keyboard.press('Enter')
    await expect(surface.getByRole('listitem', { name: 'Payments' })).toBeVisible()

    await page.reload()
    await expect(drawingsSurface(page)).toBeVisible()
    await drawingsSurface(page).getByRole('button', { name: 'Open Payments' }).click()
    await expect(elementCount(page)).toHaveText('2 elements')
  })
})

test('Duplicate and Delete in the list, and Undo brings a deleted drawing back', async ({ page, request }) => {
  await withOwnDrawings(request, async () => {
    await ownDrawings.create(request, 'Flow', AGENT_DRAWING)
    await page.goto('/#settings')
    await drawReady(page)
    await page.keyboard.press('Control+Shift+D')
    const surface = drawingsSurface(page)
    const flow = surface.getByRole('listitem', { name: 'Flow', exact: true })
    await flow.getByRole('button', { name: 'More for Flow', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Duplicate' }).click()
    await expect(surface.getByRole('listitem', { name: 'Flow copy' })).toBeVisible()
    const del = page.getByRole('menuitem', { name: 'Delete' })
    await expect(async () => {
      await flow.getByRole('button', { name: 'More for Flow', exact: true }).click()
      await expect(del).toBeVisible({ timeout: 1000 })
    }).toPass()
    await del.click()
    await expect(surface.getByRole('listitem', { name: 'Flow', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(surface.getByRole('listitem', { name: 'Flow', exact: true })).toBeVisible()
    expect((await ownDrawings.list(request)).map((card) => card.name).toSorted((a, b) => a.localeCompare(b))).toEqual([
      'Flow',
      'Flow copy',
    ])
  })
})

test.describe('sharing a drawing', () => {
  // Save to agent's folder finds arch.excalidraw taken and tries the next name.
  test.use({ allowedHttpStatuses: [409] })

  test('a drawing goes to the agent on screen, or to the one I pick elsewhere, and a copy to its folder', async ({
    page,
    request,
  }) => {
    const { id, dir } = await seedDrawingAgent()
    await withOwnDrawings(request, async () => {
      await ownDrawings.create(request, 'Arch', AGENT_DRAWING)
      await page.goto(`/#agents/${id}`)
      await drawReady(page)
      await page.keyboard.press('Control+Shift+D')
      await drawingsSurface(page).getByRole('button', { name: 'Open Arch' }).click()
      await expect(elementCount(page)).toHaveText('5 elements')
      await drawing(page).getByRole('button', { name: 'Send to agent' }).click()
      const dialog = page.getByRole('dialog', { name: 'Send to Architecture' })
      await dialog.getByRole('textbox', { name: 'Note' }).fill('Build this')
      await dialog.getByRole('button', { name: 'Send' }).click()
      await expect.poll(async () => (await prompts(page, id)).length).toBe(1)
      const [sent] = await prompts(page, id)
      expect(sent?.text).toContain('Build this\n\nMy drawing "Arch" is attached as a picture')
      expect(sent?.attachments?.[0]).toMatchObject({ name: 'Arch.png', kind: 'image', shown: true })

      await drawing(page).getByRole('button', { name: "Save to agent's folder" }).click()
      await expect.poll(() => fs.existsSync(path.join(dir, 'docs', 'arch-2.excalidraw'))).toBe(true)

      await page.goto('/#settings')
      await expect(drawingsSurface(page)).toContainText('Arch')
      await drawing(page).getByRole('button', { name: 'Send to agent' }).click()
      const picker = page.getByRole('dialog', { name: 'Which agent?' })
      await picker.getByRole('option', { name: new RegExp(path.basename(dir)) }).click()
      await page.getByRole('dialog', { name: 'Send to Architecture' }).getByRole('button', { name: 'Send' }).click()
      await expect.poll(async () => (await prompts(page, id)).length).toBe(2)
    })
  })
})

test('an .excalidraw file in Files is a drawing too, with Save to my drawings, and follows the theme', async ({
  page,
  request,
}) => {
  const { id } = await seedDrawingAgent()
  await withOwnDrawings(request, async () => {
    await page.goto(`/#agents/${id}`)
    await openFiles(page)
    await openViewerFile(page, 'arch.excalidraw')
    await expect(elementCount(page)).toHaveText('5 elements')
    await drawing(page).getByRole('button', { name: 'Save to my drawings' }).click()
    await expect.poll(async () => (await ownDrawings.list(request)).map((card) => card.name)).toEqual(['arch'])
    const canvas = drawing(page).locator('.excalidraw')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(canvas).toHaveClass(/theme--dark/)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(canvas).not.toHaveClass(/theme--dark/)
  })
})
