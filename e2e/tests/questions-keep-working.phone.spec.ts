import type { Task } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, openRequestsFromMenu, sentLine } from './support/questions.js'
import { SHIP_QUESTION, setiAnswers, workingAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test('on a phone an agent keeps working while its question waits, and uses the answer', async ({ page, request }) => {
  const asker = await workingAsker(request, 'Phone working asker')
  await page.goto('/#agents')
  await openRequestsFromMenu(page)
  await expectFitsPhone(page, 'Requests')
  const card = agentQuestions(page, asker)
  await expect(card).toContainText(SHIP_QUESTION)
  await card.getByRole('radio', { name: /^No/ }).tap()
  await expect(sentLine(page)).toHaveText(/^1 of 1 answered/)
  await page.getByRole('button', { name: 'Submit all' }).tap()
  await expect.poll(async () => setiAnswers(request, asker.id)).toEqual({ answers: { [SHIP_QUESTION]: 'No' } })
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${asker.id}`)).status).toBe('idle')
})
