import type { Page } from '@playwright/test'
import type { PushHealth, SystemInfo } from '@seti/shared'

const DAY_MS = 24 * 60 * 60 * 1000

/** Push that has failed on every device for a little over a day. */
export const FAILING_PUSH: PushHealth = {
  level: 'failing',
  failing_since: new Date(Date.now() - DAY_MS - 60 * 60 * 1000).toISOString(),
  last_error: 'The push service had a problem (503); the next notification tries again',
}

/** Answers the system read with the real data and the given push health. */
export async function servePushHealth(page: Page, health: PushHealth): Promise<void> {
  await page.route('**/api/system', async (route) => {
    const real = (await (await route.fetch()).json()) as { data: SystemInfo }
    await route.fulfill({ json: { ...real, data: { ...real.data, push: health } } })
  })
}
