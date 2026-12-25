import { BRIEF_ENV, setFinished } from './support/attention.js'
import { test } from './support/fixtures.js'
import { briefDrawsMarkdown } from './support/notice-markdown.js'
import { clearScenario } from './support/workspace-notify.js'

test.use({ serverEnv: BRIEF_ENV })

test.beforeEach(async ({ request }) => {
  await setFinished(request, 'brief')
})

test.afterEach(async ({ request }) => {
  await setFinished(request, 'silent')
})

let agents: string[] = []

test.afterEach(async ({ request }) => {
  await clearScenario(request, agents)
  agents = []
})

test("on a phone, the bar and the brief in the sheet draw each agent's Markdown", async ({ page, request }) => {
  test.setTimeout(90_000)
  agents = await briefDrawsMarkdown(page, request)
})
