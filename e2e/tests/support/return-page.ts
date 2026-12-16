import type { Page } from '@playwright/test'
import { expect } from './fixtures.js'

/** Opens the page a sign-in returns to, with a state Seti never issued, so it says it failed. */
export async function openReturnPage(page: Page): Promise<void> {
  await page.goto('/api/mcp/auth/callback?code=e2e-code&state=forged-state')
  await expect(page.getByRole('heading', { name: 'Sign-in not finished' })).toBeVisible()
}

/** The card's corner radius and whether it draws a border, as the browser computes them. */
export const cardStyle = async (page: Page) =>
  page.getByRole('main').evaluate((card) => {
    const style = getComputedStyle(card)
    return { radius: parseFloat(style.borderTopLeftRadius), border: parseFloat(style.borderTopWidth) }
  })

/** Whether the page holds any script or loads anything at all. */
export const loadsNothing = async (page: Page) =>
  page.evaluate(() => document.scripts.length === 0 && performance.getEntriesByType('resource').length === 0)
