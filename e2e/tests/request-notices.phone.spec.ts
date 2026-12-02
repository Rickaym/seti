import type { Task } from '@seti/shared'
import { PUSH_PROMPT } from './support/fake-question.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { askingAgent } from './support/questions.js'
import { BENIGN_COMMAND, commandAgent, notice, showNotices } from './support/request-notices.js'
import { planningAgent } from './support/requests.js'
import { startIdleAgent } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test('on a phone a request waits in one line above the composer and Allow in its sheet lets the agent go on', async ({
  page,
  request,
}) => {
  const open = await startIdleAgent(request, unique('Phone reader'))
  await page.goto(`/#agents/${open}`)
  const send = page.getByRole('button', { name: 'Send', exact: true })
  await expect(send).toBeVisible()
  const agent = await commandAgent(request, 'Phone notified tester', BENIGN_COMMAND)
  const line = page.locator('[data-notice-bar]')
  await expect(line).toContainText(agent.title)
  const [bar, box] = [await line.boundingBox(), await page.locator('[data-composer]').boundingBox()]
  expect((bar?.y ?? 0) + (bar?.height ?? 0), 'the line sits above the reply box').toBeLessThanOrEqual(box?.y ?? 0)
  await expectFitsPhone(page, 'request line')
  await showNotices(page)
  const card = notice(page, 'Permission', agent.title)
  await expect(card).toContainText(`Bash: ${BENIGN_COMMAND}`)
  const allow = card.getByRole('button', { name: `Allow: ${agent.title}` })
  await expectTouchTarget(allow, 'Allow')
  await expectTouchTarget(card.getByRole('button', { name: `Deny: ${agent.title}` }), 'Deny')
  await allow.tap()
  await expect(card).toHaveCount(0)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${agent.id}`)).status).toBe('idle')
})

test('on a phone a plan banner offers only Open, and a question banner its options', async ({ page, request }) => {
  await page.goto('/#settings')
  const planner = await planningAgent(request, 'Phone notified planner')
  await showNotices(page)
  const plan = notice(page, 'Permission', planner.title)
  await expect(plan.getByRole('button', { name: `Open: ${planner.title}` })).toBeVisible()
  await expect(plan.getByRole('button', { name: /^(Allow|Deny)/ })).toHaveCount(0)

  const asker = await askingAgent(request, 'Phone notified pusher', PUSH_PROMPT)
  const question = notice(page, 'Question', asker.title)
  const yes = question.getByRole('button', { name: `Yes: ${asker.title}` })
  await expectTouchTarget(yes, 'Yes')
  await expectFitsPhone(page, 'two request banners')
  await yes.tap()
  await expect(question).toHaveCount(0)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${asker.id}`)).blocked).toBeNull()
})
