import type { Page } from '@playwright/test'
import type { EaHealth } from '@seti/shared'
import { backgroundable, toBackground } from './support/background.js'
import { botDrops, botLeaves, botSays, botSends, fakeEa } from './support/fake-ea.js'
import { expect, test, toasts } from './support/fixtures.js'
import { showNotices } from './support/request-notices.js'

test.use({ permissions: ['microphone'] })

const READY: EaHealth = { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true }

const eaItem = (page: Page) => page.getByRole('contentinfo').getByRole('group', { name: 'EA', exact: true })
const status = (page: Page) => eaItem(page).getByTestId('ea-bar-status')

async function call(page: Page) {
  await backgroundable(page)
  await page.route('**/api/ea/health', async (route) => route.fulfill({ json: READY }))
  await page.route('**/api/ea/ice', async (route) => route.fulfill({ json: { iceServers: [] } }))
  const ea = await fakeEa(page)
  await page.goto('/#ea')
  await page.getByRole('main').getByRole('button', { name: 'Call', exact: true }).tap()
  await expect(status(page)).toHaveText('Listening')
  return ea
}

test('a phone call says Reconnecting while no audio comes from the EA, and Listening once it flows', async ({
  page,
}) => {
  await call(page)
  await botSends(page, false)
  await expect(status(page)).toHaveText('Reconnecting', { timeout: 5000 })
  await botSends(page, true)
  await expect(status(page)).toHaveText('Listening', { timeout: 5000 })
})

test.describe('while the network is down', () => {
  test.use({ allowedConsoleErrors: [/ERR_INTERNET_DISCONNECTED|Error fetching: TypeError: Failed to fetch/] })

  test('a phone call whose rebuilds fail stays on screen as Cannot hear, and a tap on Reconnect brings it back', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const { offers } = await call(page)
    let refuse = true
    await page.route('**/api/ea/offer', async (route) => {
      const restart = (route.request().postDataJSON() as { restart_pc?: boolean } | null)?.restart_pc === true
      await (refuse && restart ? route.abort('internetdisconnected') : route.fallback())
    })
    await botDrops(page)
    const card = page.getByRole('main').getByRole('region', { name: 'Live call' })
    await expect(card.getByTestId('ea-call-status')).toHaveText('Cannot hear', { timeout: 60_000 })
    await expect(card.getByRole('status')).toContainText('The EA cannot hear you')
    await page.screenshot({ path: test.info().outputPath('cannot-hear-after-drop.png') })
    const before = offers.length
    refuse = false
    await card.getByRole('button', { name: 'Reconnect' }).tap()
    await expect(card.getByTestId('ea-call-status')).toHaveText('Listening', { timeout: 20_000 })
    expect(offers.length).toBeGreaterThan(before)
  })
})

test('the EA ending a phone call while Seti is in the background says so on return', async ({ page }) => {
  await call(page)
  await toBackground(page)
  await botSays(page, 'server-message', { type: 'ea-call-end', reason: 'bot-idle' })
  await botLeaves(page)
  await expect(status(page)).toHaveCount(0)
  await toBackground(page, false)
  await expect(page.locator('[data-notice-bar]')).toContainText('The EA call ended')
  await showNotices(page)
  const notice = toasts(page).filter({ hasText: 'The EA call ended' })
  await expect(notice).toContainText('Nobody spoke for a while, so the EA hung up')
  await page.screenshot({ path: test.info().outputPath('ended-notice.png') })
  await notice.getByRole('button', { name: 'Dismiss' }).tap()
  await expect(notice).toHaveCount(0)
})
