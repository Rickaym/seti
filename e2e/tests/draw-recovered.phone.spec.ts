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
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.use({ allowedConsoleErrors: [EXCALIDRAW_UNLOAD] })

test.afterEach(async () => {
  await clearStoredDrawings()
})

test("on a phone, the mod's page saves a recovered drawing as a file in the picked agent", async ({
  page,
  request,
}) => {
  const { dir } = await seedDrawingAgent()
  await seedStoredDrawing('Queue', AGENT_DRAWING)
  await withDrawMod(request, async () => {
    await page.goto('/#settings/mods/draw')
    await page.getByRole('main').getByRole('button', { name: 'Recovered drawings' }).tap()
    const dialog = page.getByRole('dialog', { name: 'Recovered drawings' })
    await expectFitsPhone(page, 'the recovered drawings')
    await dialog.getByRole('button', { name: "Save to agent's folder" }).tap()
    await page
      .getByRole('dialog', { name: "Save to agent's folder" })
      .getByRole('option', { name: new RegExp(path.basename(dir)) })
      .tap()
    await expect.poll(() => fs.existsSync(path.join(dir, 'docs', 'queue.excalidraw'))).toBe(true)
    await expect(dialog.getByText('Every recovered drawing is saved as a file.')).toBeVisible()
  })
})
