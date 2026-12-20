import type { Question } from '@seti/shared'
import { CHECKS_PROMPT, PUSH_PROMPT, PUSH_QUESTION } from './support/fake-question.js'
import { apiData, expect, test } from './support/fixtures.js'
import { sectionHeading } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  agentQuestions,
  askingAgent,
  lastReply,
  openRequestsFromMenu,
  requestsSection,
  sectionCount,
  sentLine,
  expectNoSentToast,
} from './support/questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, ownSeti: 'questions.phone' })

test('on a phone the Requests tab leaves for Agents, and one Submit all answers two agents and empties it', async ({
  page,
  request,
}) => {
  const pusher = await askingAgent(request, 'Phone pusher', PUSH_PROMPT)
  const checker = await askingAgent(request, 'Phone checker', CHECKS_PROMPT)

  await page.goto('/#agents')
  await openRequestsFromMenu(page)
  await expect(page).toHaveURL(/#requests$/)
  await expect(sectionHeading(page, 'Requests')).toBeVisible()
  await expectFitsPhone(page, 'Requests')
  await page
    .getByRole('navigation', { name: 'Tabs' })
    .getByRole('button', { name: /^Agents/ })
    .tap()
  await expect(page).toHaveURL(/#agents$/)
  await expect(page.getByRole('heading', { name: 'Agents', level: 1 })).toBeVisible()

  await openRequestsFromMenu(page)
  await agentQuestions(page, pusher).getByRole('radio', { name: 'No' }).tap()
  const checks = agentQuestions(page, checker)
  await checks.getByRole('checkbox', { name: /E2E/ }).tap()
  await checks.getByRole('radio', { name: /Chat/ }).tap()
  await expect(sentLine(page)).toHaveText(/^3 of 3 answered/)
  await page.getByRole('button', { name: 'Submit all' }).tap()

  await expect(page).toHaveURL(/#requests$/)
  await expectNoSentToast(page)
  await expect(page.getByRole('main')).toContainText('Nothing waits on you.')
  await expect(requestsSection(page)).toBeVisible()
  await expect(sectionCount(requestsSection(page))).toHaveCount(0)
  await expect.poll(async () => lastReply(request, pusher.id)).toBe(`Got your answers. ${PUSH_QUESTION} No`)
  await expect.poll(async () => lastReply(request, checker.id)).toContain('E2E')
  expect(await apiData<Question[]>(request, '/questions')).toEqual([])
})

test('completed answers wait for explicit submission on a phone', async ({ page, request }) => {
  await page.clock.install()
  const pusher = await askingAgent(request, 'Phone counter', PUSH_PROMPT)
  await page.goto('/#requests')
  await agentQuestions(page, pusher).getByRole('radio', { name: 'Yes' }).tap()
  await expect(sentLine(page)).toHaveText('1 of 1 answered')
  await page.clock.runFor(6000)
  await expect(sentLine(page)).toHaveText('1 of 1 answered')
  const submit = page.getByRole('button', { name: 'Submit all' })
  await expectTouchTarget(submit, 'Submit all')
  await expectFitsPhone(page, 'Requests awaiting submission')
  await submit.tap()
  await expect
    .poll(async () => lastReply(request, pusher.id), { timeout: 15_000 })
    .toBe(`Got your answers. ${PUSH_QUESTION} Yes`)
})
