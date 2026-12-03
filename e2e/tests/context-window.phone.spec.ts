import { failureNotice, refusedAgent } from './support/context-failure.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("on a phone, a request larger than the model's window reads plainly and fits the screen", async ({
  page,
  request,
}) => {
  const id = await refusedAgent(request)
  await page.goto(`/#agents/${id}`)
  const notice = failureNotice(page)
  await expect(notice).toContainText("The request is larger than this model's window of 65,536 tokens.")
  await expect(notice.getByTestId('context-parts')).toContainText('Largest parts:')
  await expectTouchTarget(notice.locator('summary').filter({ hasText: 'Error details' }), 'Error details')
  await expectFitsPhone(page, 'the context window failure')
})
