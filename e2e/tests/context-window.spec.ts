import { failureNotice, refusedAgent, WINDOW_ERROR } from './support/context-failure.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("a request larger than the model's window says so plainly, names its largest parts and folds the raw error", async ({
  page,
  request,
}) => {
  const id = await refusedAgent(request)
  await page.goto(`/#agents/${id}`)
  const notice = failureNotice(page)
  await expect(notice).toContainText("The request is larger than this model's window of 65,536 tokens.")
  await expect(notice).toContainText('Turn off MCP servers this agent does not need')
  await expect(notice.getByTestId('context-parts')).toContainText(/Largest parts: .*about \d/)
  const raw = notice.getByText(WINDOW_ERROR, { exact: false })
  await expect(raw).toBeHidden()
  await notice.locator('summary').filter({ hasText: 'Error details' }).click()
  await expect(raw).toBeVisible()
})
