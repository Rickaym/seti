import { chooseTheme } from './support/calm-themes.js'
import { expect, test } from './support/fixtures.js'
import { appHeader, healthButton, healthSheet, needsYouItem } from './support/frame.js'
import { expectTouchTarget } from './support/phone-layout.js'
import { crowdSky, expectApart, quietSky, visibleBoxes } from './support/sky-crowd.js'

test.use({ layout: 'calm' })

test.afterEach(async ({ request }) => {
  await quietSky(request)
  await chooseTheme(request, 'default')
})

for (const theme of ['default', 'catppuccin.catppuccin', 'claude-theme.claude']) {
  test(`on a phone the crowded strip is a touch target tall and nothing in it overlaps (${theme}, light)`, async ({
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
    await expectTouchTarget(strip.getByRole('button').first(), 'the sky')
    await expectTouchTarget(needsYouItem(page), 'needs you')
    await expectTouchTarget(healthButton(page), 'the health dot', 'both')
    await expect
      .poll(async () => {
        const parts = await visibleBoxes(
          strip.locator(
            '[data-slot="sky-band"], [data-slot="sky-readout"] > *, [data-slot="sky-status"] :is(button, [role="status"])',
          ),
        )
        expectApart(parts)
        return parts.length
      })
      .toBeGreaterThan(2)
  })
}

test('on a phone the items the strip has no room for wait in the Status sheet', async ({ page, request }) => {
  await crowdSky(page, request)
  await page.goto('/')
  await expect(needsYouItem(page)).toBeVisible()
  await expect(healthButton(page)).toHaveAccessibleName(/^Status: 4 to check, \d+ more$/)
  await expect(appHeader(page).getByRole('button', { name: '12 missed' })).toBeHidden()
  await healthButton(page).click()
  const sheet = healthSheet(page)
  await expect(sheet.getByRole('button', { name: '12 missed' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'EA' })).toBeVisible()
  await sheet.getByRole('button', { name: 'EA' }).click()
  await expect(page).toHaveURL(/#ea$/)
  await expect(sheet).toHaveCount(0)
})
