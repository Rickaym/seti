import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { requestsDrawer } from './support/questions.js'
import { SHIP_QUESTION, setiAnswers, setiAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test("a question asked through ask_question shows its card in the agent's chat", async ({ page, request }) => {
  const asker = await setiAsker(request, 'Chat card asker')

  await page.goto(`/#agents/${asker.id}`)
  const card = page.getByRole('region', { name: 'Requests waiting' })
  await expect(card).toContainText(SHIP_QUESTION)
  await card.getByRole('button', { name: 'Answer' }).click()
  const drawer = requestsDrawer(page)
  await drawer.getByRole('radio', { name: /^Yes/ }).click()
  await drawer.getByRole('button', { name: 'Submit' }).click()

  await expect.poll(async () => setiAnswers(request, asker.id)).toEqual({ answers: { [SHIP_QUESTION]: 'Yes' } })
  await expect(card).toHaveCount(0)
})
