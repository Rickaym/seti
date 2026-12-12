import type { Locator, Page } from '@playwright/test'
import type { EaHealth } from '@seti/shared'
import { botSays, fakeEa } from './fake-ea.js'
import { expect } from './fixtures.js'
import { eaItem, eaRow } from './frame.js'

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

/** The live call's details, which open from its item in the sky. */
export const eaCallDetails = (page: Page) => eaItem(page).getByRole('region', { name: 'EA call' })

/** The EA row's own button, which opens the EA page and says what the EA is doing. */
export const rowButton = (page: Page) => eaRow(page).getByRole('button', { name: /^EA/ }).first()

/** Starts a call from the EA row and waits for the sky's item to listen. */
export async function startCall(page: Page): Promise<void> {
  await eaRow(page).getByRole('button', { name: 'Start an EA call' }).click()
  await expect(eaItem(page).getByTestId('ea-bar-status')).toHaveText('Listening')
}

/** Rests the pointer on the live call's item in the sky until its details open. */
export async function hoverCall(page: Page): Promise<void> {
  await eaItem(page).getByTestId('ea-bar').hover()
  await expect(eaCallDetails(page)).toBeVisible()
}

/** Opens the EA page from its row, then Settings, EA from its settings, and gives that setup card. */
export async function openSetup(page: Page): Promise<Locator> {
  const main = page.getByRole('main')
  await rowButton(page).click()
  await expect(page).toHaveURL(/#ea$/)
  await expect(main.getByRole('region', { name: 'EA setup' })).toBeVisible()
  await main.getByRole('button', { name: 'EA settings' }).click()
  await page.getByRole('button', { name: 'Voice and wake word' }).click()
  await expect(page).toHaveURL(/#settings\/ea$/)
  return main.getByRole('region', { name: 'EA setup' })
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
