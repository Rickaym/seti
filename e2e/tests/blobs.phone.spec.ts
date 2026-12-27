import { expectSamePaintInBothThemes } from './support/blob-paint.js'
import {
  expectInsideRows,
  expectMarkers,
  markPage,
  resetBlobs,
  rowsOf,
  samePage,
  seedBlobAgents,
  setBlobSettings,
  SIZE_PX,
  switchBlobs,
} from './support/blobs.js'
import { expect, test } from './support/fixtures.js'
import { setModEnabled } from './support/mods.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.afterEach(async ({ request }) => {
  await resetBlobs(request)
})

test('on a phone, rows show bookmark blobs with the same names and height, and toggle live', async ({ page }) => {
  const agents = await seedBlobAgents()
  await page.goto('/#agents')
  await markPage(page)
  await expectMarkers(page, agents, false)
  const rows = await rowsOf(page, agents)

  await switchBlobs(page, true)
  await expectMarkers(page, agents, true)
  expect(await rowsOf(page, agents)).toEqual(rows)
  await expectInsideRows(page, agents, SIZE_PX.Medium.coarse)
  await expectFitsPhone(page, 'agent list with blobs')

  await switchBlobs(page, false)
  await expectMarkers(page, agents, false)
  expect(await samePage(page)).toBe(true)
})

for (const size of ['Small', 'Medium', 'Large'] as const) {
  test(`${size} blobs stay whole inside rows that keep their height`, async ({ page, request }) => {
    const agents = await seedBlobAgents()
    await page.goto('/#agents')
    const rows = await rowsOf(page, agents)
    await setModEnabled(request, 'blobs', true)
    await setBlobSettings(request, { size })
    await page.reload()
    await expectMarkers(page, agents, true)
    await expectInsideRows(page, agents, SIZE_PX[size].coarse)
    expect(await rowsOf(page, agents)).toEqual(rows)
    await expectFitsPhone(page, `agent list with ${size} blobs`)
  })

  test(`${size} blobs stay whole inside their rows on a 320 px screen`, async ({ page, request }) => {
    const agents = await seedBlobAgents()
    await page.setViewportSize({ width: 320, height: page.viewportSize()?.height ?? 800 })
    await setModEnabled(request, 'blobs', true)
    await setBlobSettings(request, { size })
    await page.goto('/#agents')
    await expectMarkers(page, agents, true)
    await expectInsideRows(page, agents, SIZE_PX[size].coarse)
    await expectFitsPhone(page, `agent list with ${size} blobs at 320 px`)
  })
}

test('on a phone, blobs keep their colours and faces the same in light and dark mode', async ({ page, request }) => {
  await expectSamePaintInBothThemes(page, request)
})
