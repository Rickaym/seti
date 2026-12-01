import { test } from './support/fixtures.js'
import {
  answersFreeTextFromNotice,
  failureStaysUntilDismissed,
  finishedOnlyOutOfView,
  requestWaitsInItsWorkspace,
} from './support/notices-unified.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { clearScenario } from './support/workspace-notify.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

let agents: string[] = []

test.afterEach(async ({ request }) => {
  await clearScenario(request, agents)
  agents = []
})

test('on a phone, a request in another workspace waits there and shows after switching', async ({ page, request }) => {
  agents = [await requestWaitsInItsWorkspace(page, request)]
})

test('on a phone, a free-text question is answered from its notification and the agent goes on', async ({
  page,
  request,
}) => {
  agents = [await answersFreeTextFromNotice(page, request)]
})

test('on a phone, a finished turn notifies only while its agent is out of view', async ({ page, request }) => {
  agents = [await finishedOnlyOutOfView(page, request)]
})

test('on a phone, a failure stays in the notification look until dismissed', async ({ page, request }) => {
  agents = [await failureStaysUntilDismissed(page, request)]
})
