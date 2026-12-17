import type { Locator, Page } from '@playwright/test'
import type { EaHealth } from '@seti/shared'
import { botSays, fakeEa } from './fake-ea.js'
import { expect } from './fixtures.js'
import { eaItem, eaRow } from './frame.js'

const READY: EaHealth = { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true }

/** Answers the EA's health check as set up, so a press on the EA opens its page. */
export async function readyEaHealth(page: Page): Promise<void> {
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
}

/** Opens the EA page with a ready EA whose calls the fake bot in the page answers. */
export async function openReadyEa(page: Page): Promise<void> {
  await readyEaHealth(page)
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

/** The EA chip's own button, which opens the EA page and names the state, such as "EA, ready". */
export const rowButton = (page: Page) => eaRow(page).getByRole('button', { name: /^EA, / })

/** Starts a call from the EA row and waits for its live chip to listen. */
export async function startCall(page: Page): Promise<void> {
  await eaRow(page).getByRole('button', { name: 'Start an EA call' }).click()
  await expect(eaItem(page).getByTestId('ea-bar-status')).toHaveText('Listening')
}

/** The live call's card on the EA page, which holds every call control. */
export const liveCall = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Live call' })

/** Presses the chip of an EA that is not set up, opening Settings, EA, and gives its setup card. */
export async function openSetup(page: Page): Promise<Locator> {
  await rowButton(page).click()
  await expect(page).toHaveURL(/#settings\/ea$/)
  const setup = page.getByRole('main').getByRole('region', { name: 'EA setup' })
  await expect(setup).toBeVisible()
  return setup
}

/**
 * Starts an EA call where a phone starts one, on the EA page, then goes to `hash` and opens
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
