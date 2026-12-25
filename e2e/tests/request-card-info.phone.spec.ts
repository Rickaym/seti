import { REQUEST_REASONS } from '@seti/shared'
import { stopAndArchive } from './support/archive-agents.js'
import { cardInfoButton, heldSlackSend, openInfo } from './support/card-info.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { addRule, sendCard } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const REASON = REQUEST_REASONS.reviewHeld.text
const started: string[] = []
let removeRule: (() => Promise<void>) | null = null

test.beforeEach(async ({ request }) => {
  removeRule = await addRule(request, 'review', 'mcp__plugin_slack_slack')
})

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await removeRule?.()
  await stopAndArchive(request, started.splice(0))
})

test('on a phone a tap opens why Seti asks, and a tap elsewhere closes it', async ({ page, request }) => {
  started.push(await heldSlackSend(request, 'Deploy done'))
  await page.goto(`/#agents/${started[0] ?? ''}`)
  const card = sendCard(page)
  await expect(card).toContainText('Send to #deploys')
  await expect(card.getByText(REASON)).toBeHidden()
  const button = cardInfoButton(card)
  await button.tap()
  const info = openInfo(page)
  await expect(info).toContainText(REASON)
  await expectFitsPhone(page, 'a request card with its info open')
  await page.screenshot({ path: test.info().outputPath('card-info-open-phone.png') })
  await card.getByText('Send to #deploys', { exact: true }).tap()
  await expect(info).toHaveCount(0)
})

test('on a phone a broadcast keeps its caution on the card', async ({ page, request }) => {
  started.push(await heldSlackSend(request, '<!here> deploy at 5'))
  await page.goto(`/#agents/${started[0] ?? ''}`)
  const card = sendCard(page)
  await expect(card.getByText('Notifies everyone in #deploys')).toBeVisible()
  await expect(card.getByText(REASON)).toBeHidden()
  await expectFitsPhone(page, 'a broadcast request card')
})
