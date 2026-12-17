import type { Locator, Page } from '@playwright/test'
import type { AgentDesk } from '@seti/shared'
import { openAgentSettings } from './agent-settings.js'
import { apiData } from './fixtures.js'

/** The Desk row of an agent's open settings, General tab. */
export const deskRow = async (page: Page): Promise<Locator> =>
  (await openAgentSettings(page, 'General')).getByTestId('desk-summary').locator('..')

/** The desk editor of the agent titled `title`. */
export const deskDialog = (page: Page, title: string): Locator => page.getByRole('dialog', { name: `Desk of ${title}` })

export const readDesk = async (page: Page, id: string) =>
  (await apiData<AgentDesk>(page.request, `/tasks/${id}/desk`)).desk
