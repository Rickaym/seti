import { toastOnlyForOwnTurn } from './support/finished-origin.js'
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

test('a request in another workspace waits there and shows after switching', async ({ page, request }) => {
  agents = [await requestWaitsInItsWorkspace(page, request)]
})

test('a free-text question is answered from its notification and the agent goes on', async ({ page, request }) => {
  agents = [await answersFreeTextFromNotice(page, request)]
})

test('a finished turn notifies only while its agent is out of view', async ({ page, request }) => {
  agents = [await finishedOnlyOutOfView(page, request)]
})

test("a turn a group chat mention started ends without a Finished notice; the user's own turn notifies", async ({
  page,
  request,
}) => {
  agents = await toastOnlyForOwnTurn(page, request)
})

test('a failure stays in the notification look until dismissed', async ({ page, request }) => {
  agents = [await failureStaysUntilDismissed(page, request)]
})
