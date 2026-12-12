import type { Locator, Page } from '@playwright/test'
import type { EaHealth } from '@seti/shared'
import { botSays, fakeEa } from './fake-ea.js'
import { expect } from './fixtures.js'
import { eaItem } from './frame.js'

const READY: EaHealth = { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true }

/** Opens the EA page with a ready EA whose calls the fake bot in the page answers. */
export async function openReadyEa(page: Page): Promise<void> {
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  await fakeEa(page)
  await page.goto('/#ea')
}

/** The bot hears a question and runs a tool, so the call card's feed has a line and an action. */
export async function feedTheCall(page: Page): Promise<void> {
  await expect(page.getByTestId('ea-call-status')).toHaveText('Listening')
  await botSays(page, 'user-input', {
    text: 'Is anything blocked on me?',
    input_type: 'transcription',
    final: true,
    timestamp: '',
  })
  await botSays(page, 'llm-function-call-in-progress', { function_name: 'list_agents', tool_call_id: 'c1' })
}

/**
 * Starts an EA call where a Calm phone starts one, on the EA page, then goes to `hash` and opens
 * the call's sheet from the strip, which shows the EA only while a call is on.
 */
export async function openPhoneCallSheet(page: Page, hash = 'agents'): Promise<Locator> {
  await page.goto('/#ea')
  await page.getByRole('main').getByRole('button', { name: 'Call', exact: true }).tap()
  await expect(page.getByTestId('ea-call-status')).toHaveText('Listening')
  await page.goto(`/#${hash}`)
  await eaItem(page).getByRole('button', { name: 'EA call controls' }).tap()
  const sheet = page.getByRole('region', { name: 'EA call' })
  await expect(sheet).toBeVisible()
  return sheet
}
