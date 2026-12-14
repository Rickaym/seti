import type { Page } from '@playwright/test'
import { NO_LOGINS, type AccountStatus } from '@seti/shared'

const MINUTE = 60_000
const at = (ms: number) => new Date(Date.now() + ms).toISOString()

/** A signed-in account whose 5-hour window is `fiveHour` percent used and the week `weekly`. */
export function planAccount(fiveHour: number, weekly: number): AccountStatus {
  return {
    account: {
      email: 'e2e@seti.invalid',
      organization: 'Seti E2E',
      subscription_type: 'max',
      token_source: null,
      api_key_source: null,
      api_provider: null,
    },
    logins: NO_LOGINS,
    health: { state: 'ok', message: 'Using the Claude Code login of e2e@seti.invalid.' },
    usage: {
      source: 'usage_api',
      observed_at: at(0),
      windows: [
        { key: 'five_hour', label: '5-hour', utilization: fiveHour, resets_at: at(90 * MINUTE) },
        { key: 'seven_day', label: 'Weekly', utilization: weekly, resets_at: at(3 * 24 * 60 * MINUTE) },
      ],
    },
    usage_note: null,
    rate_limit_event: null,
    task_error: null,
    fetched_at: at(0),
  }
}

/** Answers the account read with the given plan usage, replacing any earlier answer. */
export async function servePlan(page: Page, status: AccountStatus): Promise<void> {
  await page.unroute('**/api/account')
  await page.route('**/api/account', async (route) => route.fulfill({ json: { data: status, meta: {} } }))
}

/** Makes the Dreaming mod show its Dreams section, as it does once a dream has run. */
export async function showDreams(page: Page): Promise<void> {
  await page.route('**/api/mods/dreaming/shown', async (route) => {
    const real = (await (await route.fetch()).json()) as { data: unknown }
    await route.fulfill({ json: { ...real, data: { shown: true } } })
  })
}
