import type { Locator, Page } from '@playwright/test'

/** The stack of request notifications. */
export const notices = (page: Page): Locator => page.getByRole('region', { name: 'Request notifications' })

/** One request notification, by the shared label of what it asks and the agent that asks. */
export const notice = (page: Page, label: string, agent: string): Locator =>
  notices(page).getByRole('region', { name: `${label} from ${agent}`, exact: true })
