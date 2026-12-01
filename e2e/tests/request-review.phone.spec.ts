import { SLACK_CHANNEL } from './support/fake-permission.js'
import { test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { addRule, archiveSenders, askedFor, SLACK_SEND } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

let removeRule: (() => Promise<void>) | null = null

test.beforeEach(async ({ request }) => {
  removeRule = await addRule(request, 'review', 'mcp__plugin_slack_slack')
})

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await removeRule?.()
  await archiveSenders(request)
})

test('on a phone a reviewed send that shows in full takes Send and No that fit', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, SLACK_SEND, {
    channel_id: SLACK_CHANNEL,
    message: 'Deploy done',
  })
  await expectTouchTarget(card.getByRole('button', { name: `Send: ${task.title}` }), 'Send')
  await expectTouchTarget(card.getByRole('button', { name: `No: ${task.title}` }), 'No')
  await expectFitsPhone(page, 'a reviewed send notification')
  await card.screenshot({ path: test.info().outputPath('review-send-notice-phone.png') })
})
