import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'

/** A row of the open More actions sheet, by its label; a count follows after a comma or a space. */
export const moreRow = (page: Page, label: string): Locator =>
  page
    .getByRole('dialog', { name: 'Agent actions' })
    .getByRole('button', { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(,| \\d|$)`) })

/** Taps a row of the phone agent's More actions sheet. */
export async function tapMoreAction(page: Page, name: string): Promise<void> {
  await page.getByTestId('agent-header').getByRole('button', { name: 'More actions' }).tap()
  await moreRow(page, name).tap()
}

/** Opens the phone agent's linked PRs from its More actions. */
export async function openAgentPrs(page: Page): Promise<Locator> {
  await tapMoreAction(page, 'Pull requests')
  const sheet = page.getByRole('dialog', { name: /^Linked PRs/ })
  await expect(sheet).toBeVisible()
  return sheet
}
