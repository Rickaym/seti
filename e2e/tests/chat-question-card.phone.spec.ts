import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions } from './support/questions.js'
import { SHIP_QUESTION, setiAnswers, setiAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test("on a phone a question from ask_question is answered in the agent's chat", async ({ page, request }) => {
  const asker = await setiAsker(request, 'Phone chat form asker')

  await page.goto(`/#agents/${asker.id}`)
  const form = agentQuestions(page, asker)
  await expect(form).toContainText(SHIP_QUESTION)
  await expectFitsPhone(page, 'question form in the chat')
  const no = form.getByRole('radio', { name: /^No/ })
  await expectTouchTarget(no)
  await no.tap()
  const submit = page.getByRole('button', { name: 'Submit', exact: true })
  await expectTouchTarget(submit)
  await submit.tap()

  await expect.poll(async () => setiAnswers(request, asker.id)).toEqual({ answers: { [SHIP_QUESTION]: 'No' } })
  await expect(form).toHaveCount(0)
  await expect(page.getByTestId('question-call')).toContainText('No')
})
