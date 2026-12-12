import path from 'node:path'
import { drawingsIn, elementCount, EXCALIDRAW_UNLOAD, seedDrawingAgent, withDrawMod } from './support/drawings.js'
import { expect, test } from './support/fixtures.js'
import { fromMore } from './support/frame.js'
import { modToggle, setModEnabled } from './support/mods.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test.use({ allowedConsoleErrors: [EXCALIDRAW_UNLOAD] })

test('on a phone, Draw turned on in Settings offers New drawing at once and asks which agent', async ({
  page,
  request,
}) => {
  const { id, dir } = await seedDrawingAgent()
  try {
    await page.goto('/#settings/mods')
    await modToggle(page, 'Draw').tap()
    await expect(modToggle(page, 'Draw')).toHaveAttribute('aria-pressed', 'true')
    await page.goto('/#agents')
    await (await fromMore(page, 'Search')).tap()
    const palette = page.getByRole('dialog', { name: 'Search Seti' })
    await palette.getByRole('combobox').fill('>new drawing')
    await palette.getByRole('option', { name: /^New drawing/ }).tap()
    const picker = page.getByRole('dialog', { name: 'New drawing' })
    await expectFitsPhone(page, 'the agent picker')
    await picker.getByRole('option', { name: new RegExp(path.basename(dir)) }).tap()
    await expect(elementCount(page)).toHaveText('0 elements')
    expect(page.url()).toContain(`#agents/${id}`)
    expect(drawingsIn(dir).filter((name) => name.startsWith('drawing-'))).toHaveLength(1)
  } finally {
    await setModEnabled(request, 'draw', false)
  }
})

test("on a phone, the mod's page offers New drawing", async ({ page, request }) => {
  await seedDrawingAgent()
  await withDrawMod(request, async () => {
    await page.goto('/#settings/mods/draw')
    const start = page.getByRole('main').getByRole('button', { name: 'New drawing' })
    await expectTouchTarget(start, 'New drawing')
    await start.tap()
    await expect(page.getByRole('dialog', { name: 'New drawing' })).toBeVisible()
    await expectFitsPhone(page, 'the agent picker from the mod page')
  })
})
