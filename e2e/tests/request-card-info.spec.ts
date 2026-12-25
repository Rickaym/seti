import { REQUEST_REASONS } from '@seti/shared'
import { stopAndArchive } from './support/archive-agents.js'
import { cardInfoButton, closeCardInfo, heldSlackSend, openCardInfo } from './support/card-info.js'
import { expect, test } from './support/fixtures.js'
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

test('a reviewed send keeps why Seti asks behind the info icon, which opens and closes', async ({ page, request }) => {
  started.push(await heldSlackSend(request, 'Deploy done'))
  await page.goto(`/#agents/${started[0] ?? ''}`)
  const card = sendCard(page)
  await expect(card).toContainText('Send to #deploys')
  await expect(card.getByText(REASON)).toBeHidden()
  await expect(card.getByText(/^denies in /)).toHaveCount(0)
  const button = cardInfoButton(card)
  await expect(button).toHaveAccessibleDescription(new RegExp(REASON))
  const info = await openCardInfo(card)
  await expect(info).toContainText(REASON)
  await expect(info).toContainText(/Denies in (1h 0m|59m)\./)
  await page.screenshot({ path: test.info().outputPath('card-info-open.png') })
  await closeCardInfo(card)
  await expect(button).toBeFocused()
})

test('a broadcast keeps its caution on the card while the routine reason waits in the info', async ({
  page,
  request,
}) => {
  started.push(await heldSlackSend(request, '<!here> deploy at 5'))
  await page.goto(`/#agents/${started[0] ?? ''}`)
  const card = sendCard(page)
  await expect(card.getByText('Notifies everyone in #deploys')).toBeVisible()
  await expect(card.getByText(REASON)).toBeHidden()
  await card.screenshot({ path: test.info().outputPath('card-caution.png') })
})
