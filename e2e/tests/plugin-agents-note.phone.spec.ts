import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import {
  addMarketplace,
  fakeClaudeCliEnv,
  installGreeter,
  marketplaceAtHome,
  resetFakeClaudeCli,
} from './support/plugin-install.js'

test.use({ serverEnv: fakeClaudeCliEnv() })

let restore: (() => void) | null = null

test.beforeEach(() => {
  resetFakeClaudeCli()
  restore = marketplaceAtHome()
})

test.afterEach(() => {
  restore?.()
})

test('a phone shows why agents do not load an installed plugin', async ({ page }) => {
  await page.goto('/#settings/plugins')
  await addMarketplace(page)
  await installGreeter(page)
  const note = page
    .getByRole('main')
    .getByText('Agents do not load it: its marketplace folder ~ is the home folder or holds it')
  await expect(note).toBeVisible()
  await expectFitsPhone(page, 'Plugins with a note on an installed plugin')
})
