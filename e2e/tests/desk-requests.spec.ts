import { randomUUID } from 'node:crypto'
import type { AuditPage, ChangeRequest, PermissionRequest } from '@seti/shared'
import { seedChangeRequest } from './support/change-requests.js'
import { openSeedDb } from './support/db.js'
import { seedLookAlikeCard, setiAsks, turnDeskOn } from './support/desks.js'
import { PLAN_TEXT } from './support/fake-permission.js'
import { PUSH_PROMPT } from './support/fake-question.js'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { askingAgent, lastReply, requestsDrawer } from './support/questions.js'
import { deployingAgent, planningAgent } from './support/requests.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("a tool call shows on the desk in Seti's frame, is answered once, and no card looks like it", async ({
  page,
  request,
}) => {
  const agent = await deployingAgent(request, 'Desk deployer')
  await turnDeskOn(page, agent.id)
  await seedLookAlikeCard(agent.id)
  const [waiting] = await apiData<PermissionRequest[]>(request, `/tasks/${agent.id}/permission-requests`)
  await page.goto(`/#desks/${agent.id}`)

  const main = page.getByRole('main')
  const asks = setiAsks(page, 'Permission')
  await expect(asks).toBeVisible()
  await expect(asks.getByText('Seti asks', { exact: true })).toBeVisible()
  await expect(asks.getByRole('button', { name: 'Always' })).toHaveCount(0)
  await expect(asks.getByRole('switch')).toHaveCount(0)
  await expect(asks.getByTestId('answer-line')).toHaveText('Allow lets this one call run, for this agent only.')
  const lookAlike = main.getByRole('article', { name: 'Permission needed' })
  await expect(lookAlike.getByTestId('card-agent')).toHaveText(/^Agent /)
  await expect(lookAlike.locator('[data-seti-request]')).toHaveCount(0)
  await expect(setiAsks(page)).toHaveCount(1)

  await asks.getByRole('button', { name: 'Allow' }).click()
  await expect(setiAsks(page)).toHaveCount(0)
  await expect(lookAlike).toBeVisible()
  const again = await request.post(`/api/tasks/${agent.id}/permission-requests/${waiting?.id ?? ''}`, {
    data: { decision: 'deny' },
  })
  expect(again.status()).toBe(409)
  const audit = await apiData<AuditPage>(request, '/audit?kind=task.permission_allowed&limit=20')
  expect(audit.events.filter((event) => event.subject_id === agent.id)).toHaveLength(1)
})

test('a change is allowed on the desk, and a value waits in the chat behind Open in chat', async ({
  page,
  request,
}) => {
  const host = `desk-${randomUUID().slice(0, 6)}.example.com`
  const { taskId } = await seedChangeRequest({ kind: 'allow_host', host }, `Asks for access to ${host}:443`)
  const db = openSeedDb()
  const key = { kind: 'api_key', env: 'DESK_FIXTURE_KEY', hosts: ['api.fixtures.example.com'] }
  const at = new Date().toISOString()
  await db.run(
    `INSERT INTO change_request (id, task_id, change, change_key, reason, profile_id, state, created_at, expires_at)
      VALUES (?, ?, ?, ?, 'The tests need the key.', 'default', 'pending', ?, ?)`,
    randomUUID(),
    taskId,
    JSON.stringify(key),
    JSON.stringify(key),
    at,
    new Date(Date.now() + 60 * 60_000).toISOString(),
  )
  await db.close()
  await turnDeskOn(page, taskId)
  await page.goto(`/#desks/${taskId}`)

  const change = setiAsks(page, 'Change')
  await expect(change).toContainText(host)
  await expect(change).toContainText('The agent says: The tests download fixtures from there.')
  await expect(change.getByTestId('answer-line')).toHaveText('Allow applies this change for this agent.')
  const value = setiAsks(page, 'Value needed')
  await expect(value).toContainText('The agent needs a value for DESK_FIXTURE_KEY')
  await expect(value.getByRole('textbox')).toHaveCount(0)

  await change.getByRole('button', { name: 'Allow' }).click()
  await expect(change).toHaveCount(0)
  const left = await apiData<ChangeRequest[]>(request, `/tasks/${taskId}/change-requests`)
  expect(left.map((pending) => pending.change.kind)).toEqual(['api_key'])

  await value.getByRole('button', { name: 'Open in chat' }).click()
  await expect(page).toHaveURL(new RegExp(`#agents/${taskId}$`))
  await expect(requestsDrawer(page)).toBeVisible()
})

test("the agent's questions are answered on the desk through the answers route", async ({ page, request }) => {
  const agent = await askingAgent(request, 'Desk asker', PUSH_PROMPT)
  await turnDeskOn(page, agent.id)
  await page.goto(`/#desks/${agent.id}`)

  const asks = setiAsks(page, 'Question')
  await expect(asks.getByTestId('answer-line')).toHaveText(
    'Your answer goes to the agent as words; it allows nothing in Seti.',
  )
  await asks.getByRole('radio', { name: /Yes/ }).click()
  await asks.getByRole('button', { name: 'Send answers' }).click()
  await expect(asks).toHaveCount(0)
  await expect.poll(async () => lastReply(request, agent.id)).toContain('Yes')
})

test("a plan shows as the agent's own text, with no link or image, and Approve lets it go on", async ({
  page,
  request,
}) => {
  const agent = await planningAgent(request, 'Desk planner')
  await turnDeskOn(page, agent.id)
  await page.goto(`/#desks/${agent.id}`)

  const asks = setiAsks(page, 'Plan')
  await expect(asks).toContainText("The agent's plan:")
  await expect(asks.locator('[data-desk-text]')).toHaveText(PLAN_TEXT)
  await expect(asks.locator('a, img')).toHaveCount(0)
  await expect(asks.getByTestId('answer-line')).toHaveText('Approve lets the agent carry out this plan.')
  await asks.getByRole('button', { name: 'Approve' }).click()
  await expect(asks).toHaveCount(0)
})
