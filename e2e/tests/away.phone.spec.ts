import { AWAY_WORDS, askWhileAway, awayItem, clearAway, transcriptText } from './support/away.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await clearAway(request)
})

test('Away is one tap on a phone, answers requests and sums up on return', async ({ page, request }) => {
  await page.goto('/#agents')
  await awayItem(page, false).tap()
  await expect(awayItem(page, true)).toBeVisible()

  const { deploy, ask, change } = await askWhileAway(request)
  expect(await transcriptText(request, deploy.id)).toContain(`Did not deploy: ${AWAY_WORDS}`)
  expect(await transcriptText(request, ask.id)).toContain(AWAY_WORDS)

  await page.goto('/#settings/notifications')
  await expect(page.getByRole('main').getByText('On until you turn it off.')).toBeVisible()
  await expectFitsPhone(page, 'notifications settings with Away on')

  await awayItem(page, true).tap()
  const summary = page.getByRole('dialog', { name: 'While you were away' })
  await expect(summary).toContainText('Seti answered 3 requests of 3 agents for you and allowed nothing.')
  await expectFitsPhone(page, 'the summary on return')
  await summary.getByRole('button', { name: new RegExp(`^${deploy.title}`) }).tap()
  await expect(page).toHaveURL(new RegExp(`#agents/${deploy.id}$`))
  for (const task of [deploy, ask, change]) {
    await expect.poll(async () => transcriptText(request, task.id)).toContain('The user is back')
  }
})
