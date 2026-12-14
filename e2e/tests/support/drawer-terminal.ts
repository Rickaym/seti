import type { Locator, Page } from '@playwright/test'

/** Starts a shell from the Terminal tab's plus: in the agent's folder, or in the home folder. */
export async function newShell(page: Page, panel: Locator, where: 'This agent' | 'Home'): Promise<void> {
  await panel.getByRole('button', { name: 'New terminal' }).click()
  await page.getByRole('menuitem', { name: where, exact: true }).click()
}
