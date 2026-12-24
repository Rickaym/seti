import type { Task } from '@seti/shared'
import { WORKING_REPLY } from './support/fake-answers.js'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, requestsSection, sentLine } from './support/questions.js'
import { SHIP_QUESTION, setiAnswers, workingAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test('an agent keeps working while its question waits, and uses the answer once it joins', async ({
  page,
  request,
}) => {
  const asker = await workingAsker(request, 'Working asker')

  await page.goto(`/#agents/${asker.id}`)
  await expect(page.getByText(WORKING_REPLY)).toBeVisible()
  await expect(page.getByText('Called seti ask_question.')).toBeVisible()

  await page.goto('/#agents')
  await requestsSection(page).click()
  const card = agentQuestions(page, asker)
  await expect(card).toContainText(SHIP_QUESTION)
  await card.getByRole('radio', { name: /^Yes/ }).click()
  await expect(sentLine(page)).toHaveText(/^1 of 1 answered/)
  await page.getByRole('button', { name: 'Submit all' }).click()

  await expect.poll(async () => setiAnswers(request, asker.id)).toEqual({ answers: { [SHIP_QUESTION]: 'Yes' } })
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${asker.id}`)).status).toBe('idle')
  expect((await apiData<Task>(request, `/tasks/${asker.id}`)).blocked).toBeNull()
})
