import type { Page } from '@playwright/test'
import type { EaHealth } from '@seti/shared'
import { botSays, fakeEa } from './fake-ea.js'
import { expect } from './fixtures.js'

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
