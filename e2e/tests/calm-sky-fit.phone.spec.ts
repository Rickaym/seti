import { chooseTheme } from './support/calm-themes.js'
import { expect, test } from './support/fixtures.js'
import { appHeader, failureMark, healthSheet, needsYouItem } from './support/frame.js'
import { expectTouchTarget } from './support/phone-layout.js'
import { crowdSky, expectApart, quietSky, visibleBoxes } from './support/sky-crowd.js'

test.use({ layout: 'calm' })

test.afterEach(async ({ request }) => {
  await quietSky(request)
  await chooseTheme(request, 'default')
})

for (const theme of ['default', 'catppuccin.catppuccin', 'claude-theme.claude']) {
  test(`on a phone the crowded strip keeps its short set, a touch target tall, nothing overlapping (${theme}, light)`, async ({
    page,
    request,
  }) => {
    await crowdSky(page, request)
    await chooseTheme(request, theme)
    await page.addInitScript(() => {
      localStorage.setItem('seti-ui-theme', 'light')
    })
    await page.goto('/')
    const strip = appHeader(page)
    await expect(needsYouItem(page)).toBeVisible()
    await expect(strip.getByRole('button', { name: /^Claude account|missed$|^Away|^Disk/ })).toHaveCount(0)
    await expectTouchTarget(strip.getByRole('button').first(), 'the sky')
    await expectTouchTarget(needsYouItem(page), 'needs you')
    await expectTouchTarget(failureMark(page), 'the failure mark', 'both')
    await expect
      .poll(async () => {
        const parts = await visibleBoxes(
          strip.locator('[data-slot="sky-band"], [data-slot="sky-readout"] > *, [data-slot="sky-status"] button'),
        )
        expectApart(parts)
        return parts.length
      })
      .toBeGreaterThan(2)
  })
}

test('on a phone the Status sheet lists every item the strip leaves out', async ({ page, request }) => {
  await crowdSky(page, request)
  await page.goto('/')
  await expect(needsYouItem(page)).toBeVisible()
  await failureMark(page).tap()
  const sheet = healthSheet(page)
  await expect(sheet.getByRole('button', { name: '12 missed' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Away off' })).toBeVisible()
  await expect(sheet.getByText('Sample on')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Disk filling up' })).toBeVisible()
  await sheet.getByRole('button', { name: '12 missed' }).tap()
  await expect(page).toHaveURL(/#requests/)
  await expect(sheet).toHaveCount(0)
})
