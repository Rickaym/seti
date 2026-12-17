import { tokenColour } from './support/calm-layout.js'
import { BUNDLED_THEMES, chooseTheme, tokenContrast } from './support/calm-themes.js'
import { expect, test } from './support/fixtures.js'
import { resetThemes } from './support/themes.js'

test.afterEach(async ({ request }) => {
  await resetThemes(request)
})

const CASES = BUNDLED_THEMES.flatMap((id) => [
  { id, look: 'calm', name: id },
  { id, look: 'classic', name: `${id} with the Classic look` },
])

for (const { id, look, name } of CASES) {
  test(`${name} keeps attention, running and failures apart and readable`, async ({ page, request }) => {
    await chooseTheme(request, id, look)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto('/#settings/general')
      await expect(page.locator('html')).toHaveAttribute('data-theme', id)
      const marked = expect(page.locator('html'))
      await (look === 'classic' ? marked.toHaveAttribute('data-look', look) : marked.not.toHaveAttribute('data-look'))
      await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${scheme}\\b`))
      const attention = await tokenColour(page, '--attention')
      expect(attention, `${scheme} attention apart from running`).not.toBe(await tokenColour(page, '--running'))
      expect(attention, `${scheme} attention apart from failures`).not.toBe(await tokenColour(page, '--destructive'))
      for (const surface of ['--background', '--sidebar', '--card', '--surface-raised', '--surface-sunken']) {
        expect(await tokenContrast(page, '--running', surface), `${scheme} running on ${surface}`).toBeGreaterThan(4.5)
        expect(await tokenContrast(page, '--attention', surface), `${scheme} attention on ${surface}`).toBeGreaterThan(
          3,
        )
        expect(await tokenContrast(page, '--destructive', surface), `${scheme} failure on ${surface}`).toBeGreaterThan(
          3,
        )
      }
      for (const [text, fill] of [
        ['--primary-foreground', '--primary'],
        ['--attention-foreground', '--attention'],
        ['--destructive-foreground', '--destructive'],
      ] as const) {
        expect(await tokenContrast(page, text, fill), `${scheme} ${text} on ${fill}`).toBeGreaterThan(4.5)
      }
    }
  })
}
