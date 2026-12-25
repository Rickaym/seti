import { setFinished } from './support/attention.js'
import { test } from './support/fixtures.js'
import { finishedNoticeDrawsMarkdown } from './support/notice-markdown.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { clearScenario } from './support/workspace-notify.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.beforeEach(async ({ request }) => {
  await setFinished(request, 'notify')
})

test.afterEach(async ({ request }) => {
  await setFinished(request, 'silent')
})

let agents: string[] = []

test.afterEach(async ({ request }) => {
  await clearScenario(request, agents)
  agents = []
})

test("a Finished notice draws the agent's bold, code and link, and a cut one leaves no marks", async ({
  page,
  request,
}) => {
  agents = await finishedNoticeDrawsMarkdown(page, request)
})
