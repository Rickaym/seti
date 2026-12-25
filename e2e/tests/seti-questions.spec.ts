import type { Question } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, requestsSection, sentLine } from './support/questions.js'
import { notice } from './support/request-notices.js'
import { CHECKS_QUESTION, SHIP_QUESTION, setiAnswers, setiAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test("an agent asks through Seti's ask_question, and the card's answers reach it as Seti's message", async ({
  page,
  request,
}) => {
  const asker = await setiAsker(request, 'Seti asker', true)
  expect(asker.blocked).toMatch(/^Asks /)

  await page.goto('/#agents')
  await requestsSection(page).click()
  const card = agentQuestions(page, asker)
  await expect(card).toContainText(SHIP_QUESTION)
  await card.getByRole('radio', { name: /^Yes/ }).click()
  await card.getByRole('checkbox', { name: /Lint/ }).click()
  await expect(sentLine(page)).toHaveText(/^2 of 2 answered/)
  await page.getByRole('button', { name: 'Submit all' }).click()

  await expect
    .poll(async () => setiAnswers(request, asker.id))
    .toEqual({ answers: { [SHIP_QUESTION]: 'Yes', [CHECKS_QUESTION]: ['Lint'] } })
  await page.goto(`/#agents/${asker.id}`)
  await expect(page.getByText('Called seti ask_question.')).toBeVisible()
})

test('a two-option question from ask_question is answered from its notification', async ({ page, request }) => {
  await page.goto('/#settings')
  const asker = await setiAsker(request, 'Seti notified')
  const card = notice(page, 'Question', asker.title)
  await card.getByRole('button', { name: `No: ${asker.title}` }).click()
  await expect(card.getByRole('status')).toHaveText('Answered No')
  await expect.poll(async () => setiAnswers(request, asker.id)).toEqual({ answers: { [SHIP_QUESTION]: 'No' } })
  const asked = await apiData<Question[]>(request, `/questions?task_id=${asker.id}&all=true`)
  expect(asked.map((question) => [question.kind, question.answer?.selected])).toEqual([['yes_no', ['No']]])
})
