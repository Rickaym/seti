import { BRIEF_ENV } from './support/attention.js'
import { test } from './support/fixtures.js'
import { briefDrawsMarkdown } from './support/notice-markdown.js'
import { clearScenario } from './support/workspace-notify.js'

test.use({ serverEnv: BRIEF_ENV })

let agents: string[] = []

test.afterEach(async ({ request }) => {
  await clearScenario(request, agents)
  agents = []
})

test("on a phone, the bar and the brief in the sheet draw each agent's Markdown", async ({ page, request }) => {
  test.setTimeout(90_000)
  agents = await briefDrawsMarkdown(page, request)
})
