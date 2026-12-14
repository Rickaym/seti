import type { Task } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, openRequestsFromMenu, sentLine } from './support/questions.js'
import { notice, showNotices } from './support/request-notices.js'
import { CHECKS_QUESTION, SHIP_QUESTION, setiAnswers, setiAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test("on a phone the card answers an agent's ask_question", async ({ page, request }) => {
  const asker = await setiAsker(request, 'Phone Seti asker', true)
  await page.goto('/#agents')
  await openRequestsFromMenu(page)
  await expectFitsPhone(page, 'Requests')
  const card = agentQuestions(page, asker)
  await card.getByRole('radio', { name: /^No/ }).tap()
  await card.getByRole('checkbox', { name: /E2E/ }).tap()
  await expect(sentLine(page)).toHaveText(/^2 of 2 answered/)
  await page.getByRole('button', { name: 'Submit all' }).tap()
  await expect
    .poll(async () => setiAnswers(request, asker.id))
    .toEqual({ answers: { [SHIP_QUESTION]: 'No', [CHECKS_QUESTION]: ['E2E'] } })
})

test('on a phone a question banner answers an ask_question with one tap', async ({ page, request }) => {
  await page.goto('/#settings')
  const asker = await setiAsker(request, 'Phone Seti notified')
  await showNotices(page)
  const banner = notice(page, 'Question', asker.title)
  const yes = banner.getByRole('button', { name: `Yes: ${asker.title}` })
  await expectFitsPhone(page, 'question banner')
  await yes.tap()
  await expect(banner).toHaveCount(0)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${asker.id}`)).blocked).toBeNull()
  await expect.poll(async () => setiAnswers(request, asker.id)).toEqual({ answers: { [SHIP_QUESTION]: 'Yes' } })
})
