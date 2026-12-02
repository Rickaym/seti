import { ELICIT_PROMPT, ELICIT_SERVER, elicitReply } from './support/fake-elicit.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, askingAgent, lastReply, openRequestsFromMenu } from './support/questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("on a phone an MCP server's confirmation fits, and Decline tells the server no", async ({ page, request }) => {
  const sender = await askingAgent(request, 'Phone mailer', ELICIT_PROMPT)

  await page.goto('/#agents')
  await openRequestsFromMenu(page)
  const card = agentQuestions(page, sender)
  await expect(card.getByText(`From ${ELICIT_SERVER}`)).toBeVisible()
  await expectFitsPhone(page, 'Requests')
  await page.screenshot({ path: test.info().outputPath('server-question-phone.png') })

  await card.getByRole('button', { name: /^Decline / }).tap()
  await expect.poll(async () => lastReply(request, sender.id)).toBe(elicitReply('decline'))
})
