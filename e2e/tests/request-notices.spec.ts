import type { PermissionRequest, Question, Task } from '@seti/shared'
import { PERMISSION_COMMAND } from './support/fake-permission.js'
import { PUSH_PROMPT, PUSH_QUESTION } from './support/fake-question.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { askingAgent, lastReply } from './support/questions.js'
import { BENIGN_COMMAND, commandAgent, expectClearOfComposers, notice, notices } from './support/request-notices.js'
import { addAskRule } from './support/request-prs.js'
import { deployingAgent, planningAgent } from './support/requests.js'
import { startIdleAgent } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test('Allow acts only once the notification is armed, and lets the agent go on', async ({ page, request }) => {
  await page.goto('/#settings')
  const agent = await commandAgent(request, 'Notified tester', BENIGN_COMMAND)
  const card = notice(page, 'Permission', agent.title)
  await expect(card).toContainText(`Bash: ${BENIGN_COMMAND}`)
  const allow = card.getByRole('button', { name: `Allow: ${agent.title}` })
  await allow.focus()
  await page.keyboard.press('Enter')
  await expect(card.getByRole('status')).toHaveCount(0)
  expect((await apiData<Task>(request, `/tasks/${agent.id}`)).blocked).not.toBeNull()
  await expect(allow).toHaveAttribute('aria-disabled', 'false')
  await page.keyboard.press('Enter')
  await expect(card.getByRole('status')).toHaveText('Allowed')
  await expect(card).toHaveCount(0)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${agent.id}`)).status).toBe('idle')
})

test("a plan, and a command one of the user's Ask rules holds, offer only Open", async ({ page, request }) => {
  const removeRule = await addAskRule(request, `Bash(${PERMISSION_COMMAND}:*)`)
  try {
    await page.goto('/#settings')
    const planner = await planningAgent(request, 'Notified planner')
    const deployer = await deployingAgent(request, 'Notified deployer')
    const deploy = notice(page, 'Permission', deployer.title)
    await expect(deploy).toContainText(`Bash: ${PERMISSION_COMMAND}`)
    await expect(deploy.getByRole('button', { name: /^(Allow|Deny)/ })).toHaveCount(0)
    const plan = notice(page, 'Permission', planner.title)
    await expect(plan).toContainText('Approve the plan')
    await expect(plan.getByRole('button', { name: /^(Allow|Deny)/ })).toHaveCount(0)
    await plan.getByRole('button', { name: `Open: ${planner.title}` }).click()
    await expect(page).toHaveURL(new RegExp(`#agents/${planner.id}$`))
    await expect(plan).toHaveCount(0)
    await expect(page.getByRole('main').getByRole('region', { name: 'Plan approval' })).toBeVisible()
  } finally {
    await removeRule()
  }
})

test('a question with two options is answered from its notification', async ({ page, request }) => {
  await page.goto('/#settings')
  const agent = await askingAgent(request, 'Notified pusher', PUSH_PROMPT)
  const card = notice(page, 'Question', agent.title)
  await card.getByRole('button', { name: `Yes: ${agent.title}` }).click()
  await expect(card.getByRole('status')).toHaveText('Answered Yes')
  await expect.poll(async () => lastReply(request, agent.id)).toContain(`${PUSH_QUESTION} Yes`)
  const asked = await apiData<Question[]>(request, `/questions?task_id=${agent.id}&all=true`)
  expect(asked.map((question) => question.answer?.selected)).toEqual([['Yes']])
})

test('notifications stand clear of the composer in view and of the status bar', async ({ page, request }) => {
  await page.goto('/#agents')
  await commandAgent(request, 'Clear of start', BENIGN_COMMAND)
  await expect(notices(page).locator('[data-notice-key]')).toHaveCount(1)
  await expect(async () => expectClearOfComposers(page), 'the notifications settle clear').toPass()

  const open = await startIdleAgent(request, unique('Clear reader'))
  await page.goto(`/#agents/${open}`)
  await expect(page.getByRole('combobox', { name: 'Reply' })).toBeVisible()
  await commandAgent(request, 'Clear of chat', BENIGN_COMMAND)
  await planningAgent(request, 'Clear planner')
  await expect(notices(page).locator('[data-notice-key]')).toHaveCount(3)
  await expect(async () => expectClearOfComposers(page), 'the notifications settle clear').toPass()
})

test('an answer given elsewhere removes the notification, and Esc dismisses one', async ({ page, request }) => {
  await page.goto('/#settings')
  const first = await commandAgent(request, 'Answered elsewhere', BENIGN_COMMAND)
  const second = await commandAgent(request, 'Dismissed here', BENIGN_COMMAND)
  const card = notice(page, 'Permission', first.title)
  await expect(card).toBeVisible()
  const [held] = await apiData<PermissionRequest[]>(request, `/tasks/${first.id}/permission-requests`)
  const answered = await request.post(`/api/tasks/${first.id}/permission-requests/${String(held?.id)}`, {
    data: { decision: 'allow' },
  })
  expect(answered.ok()).toBe(true)
  await expect(card).toHaveCount(0)

  const other = notice(page, 'Permission', second.title)
  await other.getByRole('button', { name: `Deny: ${second.title}` }).focus()
  await page.keyboard.press('Escape')
  await expect(other).toHaveCount(0)
  await expect(notices(page).locator('[data-notice="request"]')).toHaveCount(0)
  expect((await apiData<Task>(request, `/tasks/${second.id}`)).blocked).not.toBeNull()
})
