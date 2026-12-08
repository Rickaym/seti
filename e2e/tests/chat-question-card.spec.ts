import { expect, test } from './support/fixtures.js'
import { expectHint } from './support/hint.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions } from './support/questions.js'
import { CHECKS_QUESTION, SHIP_QUESTION, setiAnswers, setiAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test("two questions from ask_question are answered in the agent's chat, and the call shows the answers", async ({
  page,
  request,
}) => {
  const asker = await setiAsker(request, 'Chat form asker', true)

  await page.goto(`/#agents/${asker.id}`)
  const call = page.getByTestId('question-call')
  await expect(call).toContainText(`Ship: ${SHIP_QUESTION}`)
  await expect(call).toContainText('Waiting for your answer below')
  const form = agentQuestions(page, asker)
  await expect(form.getByRole('radiogroup', { name: 'Ship' }).getByRole('radio')).toHaveText(['Yes', 'No'])
  await expectHint(page, form.getByRole('radio', { name: /^Yes/ }), 'Tag and publish it')
  await expect(form.getByRole('checkbox', { name: /^(Unit|Lint|E2E)$/ })).toHaveCount(3)
  await form.getByRole('radio', { name: /^Yes/ }).click()
  await form.getByRole('checkbox', { name: /Lint/ }).click()
  await form.getByRole('textbox', { name: 'Other answer to Checks' }).fill('and the smoke run')
  await page.getByRole('button', { name: 'Submit', exact: true }).click()

  await expect
    .poll(async () => setiAnswers(request, asker.id))
    .toEqual({ answers: { [SHIP_QUESTION]: 'Yes', [CHECKS_QUESTION]: ['Lint', 'and the smoke run'] } })
  await expect(form).toHaveCount(0)
  await expect(page.getByText('Called seti ask_question.')).toBeVisible()
  await expect(call).toContainText('Yes')
  await expect(call).toContainText('Lint')
  await expect(call).not.toContainText('Waiting for')
})

test('an answer in my own words goes back from the chat', async ({ page, request }) => {
  const asker = await setiAsker(request, 'Chat other asker')

  await page.goto(`/#agents/${asker.id}`)
  const form = agentQuestions(page, asker)
  await form.getByRole('textbox', { name: 'Other answer to Ship' }).fill('After the freeze')
  await page.getByRole('button', { name: 'Submit', exact: true }).click()

  await expect
    .poll(async () => setiAnswers(request, asker.id))
    .toEqual({ answers: { [SHIP_QUESTION]: 'After the freeze' } })
  await expect(page.getByTestId('question-call')).toContainText('After the freeze')
})
