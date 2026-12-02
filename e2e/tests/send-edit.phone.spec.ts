import { SLACK_CHANNEL } from './support/fake-permission.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { archiveSenders, askedFor, sendCard, SLACK_SEND } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

test('on a phone a tap into the quoted message edits it in place, and Send sends the edit', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, SLACK_SEND, {
    channel_id: SLACK_CHANNEL,
    message: 'Deploy 482 is lvie on staging.',
  })
  await expectTouchTarget(card.getByRole('button', { name: /^Edit message/ }), 'the quoted message')
  await card.getByRole('button', { name: /^Edit message/ }).tap()
  const box = card.getByRole('textbox', { name: 'Message' })
  await box.fill('Deploy 482 is live on staging.')
  await expectTouchTarget(card.getByRole('button', { name: 'Reset' }), 'Reset')
  await expectFitsPhone(page, 'an edited send notification')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`notice-edited-phone-${scheme}.png`) })
  }
  await page.goto(`/#agents/${task.id}`)
  const chat = sendCard(page)
  await chat.getByRole('button', { name: /^Edit message/ }).tap()
  await chat.getByRole('textbox', { name: 'Message' }).fill('Deploy 482 is live on staging.')
  await expect(chat.getByText('Edited', { exact: true })).toBeVisible()
  await expectFitsPhone(page, 'an edited send card')
  await chat.screenshot({ path: test.info().outputPath('card-edited-phone.png') })
  await chat.getByRole('button', { name: 'Send', exact: true }).tap()
  await expect(chat).toHaveCount(0)
  await expect(page.getByRole('main')).toContainText('You edited the message before it was sent.')
})
