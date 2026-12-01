import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { requestsDrawer } from './support/questions.js'
import { SHIP_QUESTION, setiAnswers, setiAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test("on a phone a question asked through ask_question shows its card in the agent's chat", async ({
  page,
  request,
}) => {
  const asker = await setiAsker(request, 'Phone chat card asker')

  await page.goto(`/#agents/${asker.id}`)
  const card = page.getByRole('region', { name: 'Requests waiting' })
  await expect(card).toContainText(SHIP_QUESTION)
  await expectFitsPhone(page, 'question card in the chat')
  await card.getByRole('button', { name: 'Answer' }).tap()
  const drawer = requestsDrawer(page)
  await drawer.getByRole('radio', { name: /^No/ }).tap()
  await drawer.getByRole('button', { name: 'Submit' }).tap()

  await expect.poll(async () => setiAnswers(request, asker.id)).toEqual({ answers: { [SHIP_QUESTION]: 'No' } })
  await expect(card).toHaveCount(0)
})
