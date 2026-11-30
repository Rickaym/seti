import type { Page } from '@playwright/test'
import type { CallHold, EaHealth } from '@seti/shared'
import { fakeEa } from './fake-ea.js'

const READY: EaHealth = { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true }

/** A ready EA, and the hold Seti reports for the Android app. */
export async function holdReady(page: Page, hold: CallHold): Promise<void> {
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  await page.route('**/api/devices/call/hold', async (route) => route.fulfill({ json: { data: hold } }))
  await fakeEa(page)
}

/** Each time the page asks the Android app to hold the call; Chromium has no app to open. */
export async function holdAsks(page: Page): Promise<string[]> {
  const asks: string[] = []
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.enable')
  cdp.on('Page.frameRequestedNavigation', ({ url }) => {
    if (url.startsWith('intent://hold')) {
      asks.push(url)
    }
  })
  return asks
}

export async function micChain(page: Page): Promise<string[]> {
  await page.evaluate(() => {
    window.location.hash = '#settings/ea'
  })
  return page.getByTestId('ea-mic-chain').locator('li').allInnerTexts()
}
