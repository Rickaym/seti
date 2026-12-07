import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectSwitchTarget } from './support/phone-layout.js'
import { eachSettingSwitch } from './support/setting-switches.js'

test('on/off settings on the app settings pages are switches that answer a tap', async ({ page }) => {
  await eachSettingSwitch(page, async (control) => {
    await control.scrollIntoViewIfNeeded()
    await expect(control).toBeInViewport()
    await expectSwitchTarget(control)
  })
  await expectFitsPhone(page, 'EA settings')
  await page.goto('/#settings/general')
  const grouping = page.getByRole('main').getByRole('switch', { name: 'Group calls', exact: true })
  const before = await grouping.getAttribute('aria-checked')
  await grouping.tap()
  await expect(grouping).not.toHaveAttribute('aria-checked', before ?? '')
  await grouping.tap()
  await expect(grouping).toHaveAttribute('aria-checked', before ?? '')
})
