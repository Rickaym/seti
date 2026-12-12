import { serveLimits } from './support/account-limits.js'
import { expect, test } from './support/fixtures.js'
import { reachStatusItem } from './support/frame.js'

test('each saved login on Runtimes shows its usage bars, and Refresh reads them again', async ({ page }) => {
  const served = await serveLimits(page)
  await page.goto('/#settings/runtimes')
  const claude = page.getByRole('main').getByRole('region', { name: 'Claude Code' })
  const logins = claude.getByRole('region', { name: 'Saved logins' })
  const row = (name: string) => logins.getByTestId('saved-login').filter({ hasText: name })

  const home = row('Home')
  const homeWeekly = home.getByRole('meter', { name: 'Home Weekly' })
  await expect(homeWeekly).toHaveAttribute('aria-valuenow', '92')
  await expect(homeWeekly).toHaveAttribute('data-level', 'warning')
  await expect(home.getByTestId('account-read')).toHaveText('Read 2h ago')

  const work = row('Work')
  const workFiveHour = work.getByRole('meter', { name: 'Work 5-hour' })
  await expect(workFiveHour).toHaveAttribute('data-level', 'normal')
  await expect(workFiveHour).toHaveAttribute('aria-valuetext', /^40%, resets in 1h (29|30)m/)
  await expect(work.getByTestId('account-agents')).toHaveText('used by 2 agents')
  await expect(work.getByTestId('usage-source')).toHaveText(
    'From the Claude Code usage API. Last agent rate limit event: allowed on five_hour in "Fix the build", 5m ago.',
  )
  await expect(claude.getByTestId('usage-source'), 'only the login in use says where it was read').toHaveCount(1)

  const spare = row('Spare').getByTestId('account-usage')
  await expect(spare).toHaveText('No usage read yet')
  await expect(spare).toHaveClass(/text-muted-foreground/)
  await expect(row('Spare').getByRole('meter')).toHaveCount(0)

  await expect(claude.getByRole('meter', { name: 'Claude token 5-hour' })).toHaveAttribute('aria-valuenow', '10')

  await logins.getByRole('button', { name: 'Refresh' }).click()
  await expect.poll(served.refreshes).toBe(1)
})

test('Usage no longer lists accounts', async ({ page }) => {
  await serveLimits(page)
  await page.goto('/#settings/usage')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'Usage', level: 2 })).toBeVisible()
  await expect(main.getByRole('region', { name: 'Accounts', exact: true })).toHaveCount(0)
})

test('the plan meter adds the fullest other window, and its hint lists every account', async ({ page }) => {
  await serveLimits(page)
  await page.goto('/#home')
  const item = await reachStatusItem(page, /^Claude account/)
  await expect(item).toHaveAccessibleName(/^Claude account Work: 5-hour 40%, weekly 20%.*; Home weekly 92%$/)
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
