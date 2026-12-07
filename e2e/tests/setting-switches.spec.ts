import { expect, test } from './support/fixtures.js'
import { eachSettingSwitch } from './support/setting-switches.js'

test('on/off settings on the app settings pages are switches', async ({ page }) => {
  await eachSettingSwitch(page, async (control) => {
    await expect(control).toHaveAttribute('aria-checked', /^(true|false)$/)
    await expect(control).toHaveAttribute('data-state', /^(checked|unchecked)$/)
  })
})
