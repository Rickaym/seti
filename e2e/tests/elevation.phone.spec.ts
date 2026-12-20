import { seedIdleAgent } from './support/agent-chrome.js'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'

test('on a phone the message box is raised above the chat, in light and dark', async ({ page }) => {
  const id = await seedIdleAgent('Raised box phone agent')
  await page.goto(`/#agents/${id}`)
  const box = page.getByRole('main').getByTestId('message-box')
  await expect(box).toBeVisible()
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await expect(page.locator('html')).toContainClass(scheme)
    await expect(box).toHaveCSS('background-color', await tokenColour(page, '--surface-raised'))
    await expect(box).toHaveCSS('border-top-width', '0px')
    const shadow = await box.evaluate((el) => getComputedStyle(el).boxShadow)
    expect(shadow).toContain(await tokenColour(page, '--edge-raised'))
  }
})
