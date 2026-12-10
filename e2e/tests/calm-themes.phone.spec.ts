import { startCalm, tokenColour } from './support/calm-layout.js'
import { chooseTheme, tokenContrast } from './support/calm-themes.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { resetThemes } from './support/themes.js'

test.afterEach(async ({ request }) => {
  await resetThemes(request)
})

const CASES = [
  ['claude-theme.claude', 'dark'],
  ['catppuccin.catppuccin', 'light'],
] as const

for (const [id, scheme] of CASES) {
  test(`the phone shows ${id} in ${scheme} with the Calm layout, its marks apart`, async ({ page, request }) => {
    await chooseTheme(request, id)
    await startCalm(page)
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto('/#settings/general')
    await expect(page.locator('html')).toHaveAttribute('data-theme', id)
    await expect(page.locator('html')).toHaveAttribute('data-layout', 'calm')
    expect(await tokenColour(page, '--attention')).not.toBe(await tokenColour(page, '--running'))
    expect(await tokenContrast(page, '--primary-foreground', '--primary')).toBeGreaterThan(4.5)
    await expectFitsPhone(page, `Settings, General in ${id} ${scheme}`)
  })
}
