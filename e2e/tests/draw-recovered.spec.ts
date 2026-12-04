import fs from 'node:fs'
import path from 'node:path'
import {
  AGENT_DRAWING,
  clearStoredDrawings,
  EXCALIDRAW_UNLOAD,
  seedDrawingAgent,
  seedStoredDrawing,
  withDrawMod,
} from './support/drawings.js'
import { apiData, expect, test } from './support/fixtures.js'

test.use({ allowedConsoleErrors: [EXCALIDRAW_UNLOAD] })

test.afterEach(async () => {
  await clearStoredDrawings()
})

test('a drawing the 2.0.0 list kept is offered once, and saved as a file with its name in the picked agent', async ({
  page,
  request,
}) => {
  const { dir } = await seedDrawingAgent()
  await seedStoredDrawing('Payments flow', AGENT_DRAWING)
  await withDrawMod(request, async () => {
    await page.goto('/#settings')
    await expect(page.getByText('1 drawing from the drawings list waits to be saved as a file')).toBeVisible()
    await page.keyboard.press('Control+k')
    await page.keyboard.type('>Recovered drawings')
    await page.getByRole('option', { name: /^Recovered drawings/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Recovered drawings' })
    await dialog
      .getByRole('listitem', { name: 'Payments flow' })
      .getByRole('button', { name: "Save to agent's folder" })
      .click()
    await page
      .getByRole('dialog', { name: "Save to agent's folder" })
      .getByRole('option', { name: new RegExp(path.basename(dir)) })
      .click()
    const file = path.join(dir, 'docs', 'payments-flow.excalidraw')
    await expect.poll(() => fs.existsSync(file)).toBe(true)
    expect(fs.readFileSync(file, 'utf8')).toBe(AGENT_DRAWING)
    await expect(dialog.getByText('Every recovered drawing is saved as a file.')).toBeVisible()
    expect(await apiData<unknown[]>(request, '/mods/draw/recovered')).toEqual([])
  })
})

test('with no drawing kept, Recovered drawings is not offered', async ({ page, request }) => {
  await withDrawMod(request, async () => {
    await page.goto('/#settings/mods/draw')
    await expect(page.getByRole('main').getByRole('button', { name: 'New drawing' })).toBeVisible()
    await expect(page.getByRole('main').getByRole('button', { name: 'Recovered drawings' })).toHaveCount(0)
  })
})
