import type { Question } from '@seti/shared'
import { CHECKS_PROMPT, CHECKS_QUESTION, PUSH_PROMPT, PUSH_QUESTION, REPORT_QUESTION } from './support/fake-question.js'
import { apiData, expect, test } from './support/fixtures.js'
import { needsYouList } from './support/frame.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  agentQuestions,
  askingAgent,
  lastReply,
  nothingWaits,
  requestsSection,
  sectionCount,
  sentLine,
  expectNoSentToast,
} from './support/questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, ownSeti: 'questions' })

test('two agents ask through AskUserQuestion and one Submit all answers both', async ({ page, request }) => {
  const pusher = await askingAgent(request, 'Pusher', PUSH_PROMPT)
  const checker = await askingAgent(request, 'Checker', CHECKS_PROMPT)
  expect(pusher.blocked).toBe(`Asks a question: ${PUSH_QUESTION}`)
  expect(checker.blocked).toBe(`Asks 2 questions: ${CHECKS_QUESTION}`)

  await page.goto('/#agents')
  await expect(sectionCount(requestsSection(page))).toHaveText('3')
  await page.goto(`/#agents/${checker.id}`)
  const needsYou = needsYouList(page)
  await expect(needsYou.locator(`[data-task-id="${checker.id}"]`)).toContainText('Asks 2 questions')
  const call = page.getByTestId('question-call')
  await expect(call).toContainText('Asked you 2 questions')
  await expect(call).toContainText(`Checks: ${CHECKS_QUESTION}`)
  await expect(call).toContainText('Waiting for you')
  await requestsSection(page).click()

  await expect(page.getByRole('heading', { name: 'Requests' })).toBeVisible()
  const push = agentQuestions(page, pusher)
  const checks = agentQuestions(page, checker)
  await expect(push.getByRole('radiogroup', { name: 'Push' }).getByRole('radio')).toHaveText(['Yes', 'No'])
  await push.getByRole('radio', { name: 'Yes' }).click()
  await checks.getByRole('checkbox', { name: /Unit/ }).click()
  await checks.getByRole('checkbox', { name: /Lint/ }).click()
  await checks.getByRole('textbox', { name: 'Other answer to Checks' }).fill('and the build')
  await checks.getByRole('textbox', { name: 'Other answer to Report' }).fill('Email me')
  await expect(sentLine(page)).toHaveText(/^3 of 3 answered/)
  await page.getByRole('button', { name: 'Submit all' }).click()

  await expect(nothingWaits(page)).toBeVisible()
  await expect(page).toHaveURL(/#requests$/)
  await expect(push).toHaveCount(0)
  await expect(checks).toHaveCount(0)
  await expectNoSentToast(page)
  await expect(requestsSection(page)).toBeVisible()
  await expect(sectionCount(requestsSection(page))).toHaveCount(0)
  await expect.poll(async () => lastReply(request, pusher.id)).toBe(`Got your answers. ${PUSH_QUESTION} Yes`)
  await expect
    .poll(async () => lastReply(request, checker.id))
    .toBe(`Got your answers. ${CHECKS_QUESTION} Unit + Lint + and the build | ${REPORT_QUESTION} Email me`)
  expect(await apiData<Question[]>(request, '/questions')).toEqual([])

  await page.goto(`/#agents/${checker.id}`)
  await expect(call).toContainText('Unit, Lint, and the build')
  await expect(call).toContainText('Email me')
  await expect(page.getByRole('button', { name: 'Answer 2 requests' })).toHaveCount(0)
})

test("Skip dismisses an agent's questions, it goes on, and the emptied page says nothing waits", async ({
  page,
  request,
}) => {
  const skipped = await askingAgent(request, 'Skipped', PUSH_PROMPT)
  await page.goto('/#requests')
  const group = agentQuestions(page, skipped)
  await group.getByRole('button', { name: `Skip ${skipped.title}` }).click()
  await expect(group).toHaveCount(0)
  await expect(nothingWaits(page)).toBeVisible()
  await expect(page).toHaveURL(/#requests$/)
  await expectNoSentToast(page)
  await expect
    .poll(async () => lastReply(request, skipped.id))
    .toMatch(/^No answers: The user dismissed your questions/)
  await expect
    .poll(async () => (await apiData<{ blocked: string | null }>(request, `/tasks/${skipped.id}`)).blocked)
    .toBeNull()
})

test('the page stays while questions remain and once they are gone, and Back returns to where the user came from', async ({
  page,
  request,
}) => {
  const pusher = await askingAgent(request, 'Stayer', PUSH_PROMPT)
  const checker = await askingAgent(request, 'Waiter', CHECKS_PROMPT)
  await page.goto(`/#agents/${pusher.id}`)
  await requestsSection(page).click()
  await expect(page).toHaveURL(/#requests$/)
  await agentQuestions(page, pusher).getByRole('radio', { name: 'No' }).click()
  await page.getByRole('button', { name: 'Submit all' }).click()

  await expect(sentLine(page)).toContainText('Sent 1 answer')
  await expect(page).toHaveURL(/#requests$/)
  await expect(agentQuestions(page, checker)).toBeVisible()
  await expect(agentQuestions(page, pusher)).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`#agents/${pusher.id}$`))

  await page.goto('/#requests')
  await page.getByRole('button', { name: `Skip ${checker.title}` }).click()
  await expect(nothingWaits(page)).toBeVisible()
  await expect(page).toHaveURL(/#requests$/)
  expect(await apiData<Question[]>(request, '/questions')).toEqual([])
})

test('with every answer picked Submit all runs by itself after five seconds, and Hold stops it', async ({
  page,
  request,
}) => {
  const pusher = await askingAgent(request, 'Counter', PUSH_PROMPT)
  await page.goto('/#requests')
  const push = agentQuestions(page, pusher)
  await push.getByRole('radio', { name: 'Yes' }).click()
  await expect(sentLine(page)).toHaveText(/^1 of 1 answered, sends in [45]s$/)
  await page.getByRole('button', { name: 'Hold', exact: true }).click()
  await expect(sentLine(page)).toHaveText(/^1 of 1 answered/)
  await expect(page.getByRole('button', { name: 'Hold', exact: true })).toHaveCount(0)
  await expect(push, 'held, nothing counts or is sent').toBeVisible()

  await push.getByRole('radio', { name: 'No' }).click()
  await expect(sentLine(page)).toHaveText(/sends in \ds$/)
  await expect(nothingWaits(page)).toBeVisible({ timeout: 10_000 })
  await expect.poll(async () => lastReply(request, pusher.id)).toBe(`Got your answers. ${PUSH_QUESTION} No`)
})
