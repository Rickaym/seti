import { fakeGhEnv } from './support/fake-gh-env.js'
import { SLACK_CHANNEL } from './support/fake-permission.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { notice } from './support/request-notices.js'
import { askedNotice } from './support/request-plain.js'
import { archiveStarted, seedLeasePr } from './support/request-prs.js'
import { addRule, archiveSenders, askedFor, deploySend, SLACK_SEND, SLACK_UPLOAD } from './support/request-sends.js'

test.use({ serverEnv: { ...FAKE_CLAUDE_ENV, ...fakeGhEnv() }, failureToasts: true })

let removeRule: (() => Promise<void>) | null = null

test.beforeEach(async ({ request }) => {
  seedLeasePr()
  removeRule = await addRule(request, 'review', 'mcp__plugin_slack_slack')
})

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await removeRule?.()
  await archiveSenders(request)
  await archiveStarted(request)
})

test('a send the user reviews takes Send and No on the notification when all of it shows', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const short = await askedFor(page, request, SLACK_SEND, { channel_id: SLACK_CHANNEL, message: 'Deploy done' })
  const send = short.card.getByRole('button', { name: `Send: ${short.task.title}` })
  await expect(send).toHaveAttribute('aria-disabled', 'false')
  await expect(short.card.getByRole('button', { name: `More answers: ${short.task.title}` })).toHaveCount(0)
  await short.card.screenshot({ path: test.info().outputPath('review-send-notice-desktop.png') })
  await send.click()
  await expect(short.card).toHaveCount(0)

  const long = await askedFor(page, request, SLACK_SEND, deploySend)
  const held = long.card.getByRole('button', { name: `Send: ${long.task.title}` })
  await expect(held).toHaveAttribute('aria-disabled', 'true')
  await long.card.getByRole('button', { name: 'More', exact: true }).click()
  await expect(held).toHaveAttribute('aria-disabled', 'false')
})

test('a reviewed send that notifies everyone, uploads, or goes somewhere unnamed gets only Open', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  for (const [tool, input] of [
    [SLACK_SEND, { channel_id: SLACK_CHANNEL, message: '<!here> deploy at 5' }],
    [SLACK_UPLOAD, { channel_id: SLACK_CHANNEL, file_id: 'F0E2EFILE02', title: 'p95.png' }],
    [SLACK_SEND, { channel_id: 'C0E2ENEVERSEEN', message: 'Deploy done' }],
  ] as const) {
    const { task, card } = await askedFor(page, request, tool, { ...input })
    await expect(card.getByRole('button', { name: `Open: ${task.title}` })).toBeVisible()
    await expect(card.getByRole('button', { name: /^(Send|Yes|No|Allow|Deny):/ })).toHaveCount(0)
  }
})

test("a raw command the user's Ask rule holds gets only Open", async ({ page, request }) => {
  const removeAsk = await addRule(request, 'ask', 'Bash(gh pr merge:*)')
  try {
    await page.goto('/#settings')
    const raw = 'for p in 2136; do gh pr merge $p -R acme/tool --merge; done'
    const { task, card } = await askedNotice(page, request, raw)
    await expect(notice(page, 'Permission', task.title)).toContainText('gh pr merge $p')
    await expect(card.getByRole('button', { name: /^(Yes|No|Allow|Deny):/ })).toHaveCount(0)
  } finally {
    await removeAsk()
  }
})
