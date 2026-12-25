import { setFinished } from './support/attention.js'
import { toastOnlyForOwnTurn } from './support/finished-origin.js'
import { expect, test } from './support/fixtures.js'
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
  await setFinished(request, 'silent')
  await clearScenario(request, agents)
  agents = []
})

test('finished turns start silent and their settings survive reload independently of Active', async ({ page }) => {
  await page.goto('/#settings/notifications')
  const finished = page.getByRole('combobox', { name: 'Finished', exact: true })
  const active = page.getByRole('combobox', { name: 'Active tier' })
  const failures = page.getByRole('switch', { name: 'Failures' })
  await expect(finished).toHaveText('Silent')
  await expect(failures).toBeChecked()
  await finished.click()
  await page.getByRole('option', { name: 'Brief', exact: true }).click()
  await expect(finished).toHaveText('Brief')
  await expect(active).toHaveText('Push')
  await page.reload()
  await expect(finished).toHaveText('Brief')
  await expect(active).toHaveText('Push')
})

test('a request in another workspace waits there and shows after switching', async ({ page, request }) => {
  agents = [await requestWaitsInItsWorkspace(page, request)]
})

test('a free-text question is answered from its notification and the agent goes on', async ({ page, request }) => {
  agents = [await answersFreeTextFromNotice(page, request)]
})

test('a finished turn notifies only while its agent is out of view', async ({ page, request }) => {
  await setFinished(request, 'notify')
  agents = [await finishedOnlyOutOfView(page, request)]
})

test("a turn a group chat mention started ends without a Finished notice; the user's own turn notifies", async ({
  page,
  request,
}) => {
  await setFinished(request, 'notify')
  agents = await toastOnlyForOwnTurn(page, request)
})

test('a failure stays in the notification look until dismissed', async ({ page, request }) => {
  agents = [await failureStaysUntilDismissed(page, request)]
})
