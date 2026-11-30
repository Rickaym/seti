import type { PermissionRequest, Question, Task } from '@seti/shared'
import { PERMISSION_DONE } from './support/fake-permission.js'
import { PUSH_PROMPT, PUSH_QUESTION } from './support/fake-question.js'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { askingAgent, lastReply } from './support/questions.js'
import { notice, notices } from './support/request-notices.js'
import { deployingAgent, planningAgent } from './support/requests.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test('Allow on a light tool call notification lets the agent go on', async ({ page, request }) => {
  await page.goto('/#settings')
  const agent = await deployingAgent(request, 'Notified deploy')
  const card = notice(page, 'Permission', agent.title)
  await expect(card).toContainText('Bash: make deploy')
  await expect(card.getByRole('button', { name: `Deny: ${agent.title}` })).toBeVisible()
  await card.getByRole('button', { name: `Allow: ${agent.title}` }).click()
  await expect(card.getByRole('status')).toHaveText('Allowed')
  await expect(card).toHaveCount(0)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${agent.id}`)).status).toBe('idle')
  expect(await lastReply(request, agent.id)).toBe(PERMISSION_DONE)
})

test('a plan approval notification offers only Open, which opens the agent', async ({ page, request }) => {
  await page.goto('/#settings')
  const agent = await planningAgent(request, 'Notified planner')
  const card = notice(page, 'Permission', agent.title)
  await expect(card).toContainText('Approve the plan')
  await expect(card.getByRole('button', { name: /^(Allow|Deny)/ })).toHaveCount(0)
  await card.getByRole('button', { name: `Open: ${agent.title}` }).click()
  await expect(page).toHaveURL(new RegExp(`#agents/${agent.id}$`))
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('region', { name: 'Plan approval' })).toBeVisible()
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

test('an answer given elsewhere removes the notification, and Esc dismisses one', async ({ page, request }) => {
  await page.goto('/#settings')
  const first = await deployingAgent(request, 'Answered elsewhere')
  const second = await deployingAgent(request, 'Dismissed here')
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
  await expect(notices(page)).toBeHidden()
  expect((await apiData<Task>(request, `/tasks/${second.id}`)).blocked).not.toBeNull()
})
