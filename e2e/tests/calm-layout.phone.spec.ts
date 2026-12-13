import { fontOf } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('the phone tab bar marks the current tab and More titles its page in the heading face', async ({ page }) => {
  await page.goto('/#home')
  const tabs = page.getByRole('navigation', { name: 'Tabs' })
  await expect(tabs.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  await tabs.getByRole('button', { name: 'More' }).tap()
  await expect(tabs.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page')
  const heading = page.getByRole('region', { name: 'More' }).getByRole('heading', { name: 'More' })
  expect(await fontOf(heading)).toMatch(/^"Source Serif 4 Variable"/)
  await expectFitsPhone(page, 'More')
})
