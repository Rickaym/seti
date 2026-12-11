import type { Page } from '@playwright/test'
import { serveLimits } from './support/account-limits.js'
import { expect, test } from './support/fixtures.js'
import { reachStatusItem } from './support/frame.js'

const accounts = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Accounts', exact: true })

async function expectAccountsCard(page: Page): Promise<void> {
  const card = accounts(page)
  await expect(card.getByRole('region')).toHaveCount(3)
  const order = await card.locator('[data-account]').evaluateAll((nodes) => nodes.map((n) => n.ariaLabel))
  expect(order).toEqual(['Home', 'Work', 'openai'])

  const home = card.getByRole('region', { name: 'Home' })
  await expect(home.getByText('Near limit')).toBeVisible()
  await expect(home.getByRole('meter', { name: 'Home Weekly' })).toHaveAttribute('aria-valuenow', '92')
  await expect(home.getByRole('meter', { name: 'Home Weekly' })).toHaveAttribute('data-level', 'warning')
  await expect(home).toContainText('Read while Claude Code used this login')
  await expect(home).toContainText(/Read 2h ago$/)

  const work = card.getByRole('region', { name: 'Work' })
  await expect(work.getByText('In use')).toBeVisible()
  await expect(work.getByRole('meter', { name: 'Work 5-hour' })).toHaveAttribute('data-level', 'normal')
  await expect(work.getByTestId('account-agents')).toHaveText('Used by 2 agents')
  await expect(work).toContainText(/resets in 1h (29|30)m/)

  const key = card.getByRole('region', { name: 'openai' })
  await expect(key.getByRole('meter')).toHaveCount(0)
  const note = key.getByText(/no plan limits for an API key/)
  await expect(note).toHaveClass(/text-muted-foreground/)
  await expect(key.getByTestId('account-agents')).toHaveText('Used by 1 agent')
}

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('Usage opens with every account, nearest a limit first, and Refresh reads them again', async ({ page }) => {
    const served = await serveLimits(page)
    await page.goto('/#settings/usage')
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { name: 'Usage', level: 2 })).toBeVisible()
    const regions = main.getByRole('region')
    await expect(regions.first()).toHaveAccessibleName('Accounts')
    await expectAccountsCard(page)
    await accounts(page).getByRole('button', { name: 'Refresh' }).click()
    await expect.poll(served.refreshes).toBe(1)
  })

  test('the plan meter adds the fullest other window, and its hint lists every account', async ({ page }) => {
    await serveLimits(page)
    await page.goto('/#home')
    const item = await reachStatusItem(page, /^Claude account/)
    await expect(item).toHaveAccessibleName(/^Claude account: 5-hour 40%, weekly 20%.*; Home weekly 92%$/)
    const bars = item.getByTestId('usage-bar')
    await expect(bars).toHaveCount(2)
    await expect(bars.last()).toHaveAttribute('data-account', 'claude:home')
    await expect(bars.last()).toHaveAttribute('data-level', 'warning')

    await item.hover()
    const lines = page.getByTestId('account-lines').filter({ visible: true })
    await expect(lines).toContainText('Home: 5-hour 30%, weekly 92%')
    await expect(lines).toContainText('Work: 5-hour 40%, weekly 20%')
    await expect(lines).toContainText('openai: no limits to read')
  })
})

test('the classic layout keeps the Accounts card at the top of Usage', async ({ page }) => {
  await serveLimits(page)
  await page.goto('/#settings/usage')
  await expectAccountsCard(page)
})
