import { questionTitleDrawsMarkdown, statusLineDrawsMarkdown } from './support/agent-text.js'
import { test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { settleOthers } from './support/requests.js'
import { clearScenario } from './support/workspace-notify.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

let agents: string[] = []

test.afterEach(async ({ request }) => {
  await settleOthers(request, [])
  await clearScenario(request, agents)
  agents = []
})

test('on a phone, an agent status line with marks shows bold and code on its row', async ({ page, request }) => {
  agents = [await statusLineDrawsMarkdown(page, request)]
})

test("on a phone, a question's notification draws the agent's marks in its title", async ({ page, request }) => {
  agents = [await questionTitleDrawsMarkdown(page, request)]
})
