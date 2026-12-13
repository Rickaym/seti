import { ELICIT_PROMPT, ELICIT_QUESTION, ELICIT_SERVER, elicitReply } from './support/fake-elicit.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, askingAgent, lastReply, requestsSection, sentLine } from './support/questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("an MCP server's confirmation shows as its own words, and the user's Yes goes back to it", async ({
  page,
  request,
}) => {
  const sender = await askingAgent(request, 'Mailer', ELICIT_PROMPT)

  await page.goto('/#agents')
  await requestsSection(page).click()
  const card = agentQuestions(page, sender)
  await expect(card.getByText(`From ${ELICIT_SERVER}`)).toBeVisible()
  await expect(card.getByText(ELICIT_QUESTION, { exact: true })).toBeVisible()
  await expect(card.locator('b')).toHaveCount(0)
  await expect(card.getByRole('textbox')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('server-question.png') })

  await card.getByRole('radio', { name: 'Yes' }).click()
  await expect(sentLine(page)).toHaveText(/^1 of 1 answered/)
  await page.getByRole('button', { name: 'Submit all' }).click()
  await expect.poll(async () => lastReply(request, sender.id)).toBe(elicitReply('accept', 'ALLOW_ONCE'))
})
