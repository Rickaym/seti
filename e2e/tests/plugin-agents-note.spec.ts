import { expect, test } from './support/fixtures.js'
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

test('an installed plugin says why agents do not load it, as a plain note', async ({ page }) => {
  await page.goto('/#settings/plugins')
  await addMarketplace(page)
  await installGreeter(page)
  const note = page
    .getByRole('main')
    .getByText('Agents do not load it: its marketplace folder ~ is the home folder or holds it')
  await expect(note).toBeVisible()
  await expect(note).not.toHaveClass(/text-destructive/)
})
