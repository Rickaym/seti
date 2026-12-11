import type { APIRequestContext } from '@playwright/test'
import { STARTS_NONE_WORKERS_OFF, WORKER_STARTS_NONE, type Envelope, type Task } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { NO_SETI_TOOLS, setiPrompt } from './support/fake-claude.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { transcript } from './support/restart.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

async function startAgent(request: APIRequestContext, title: string): Promise<Task> {
  const response = await request.post('/api/tasks', { data: { title, prompt: 'Say hello', sandbox: false } })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const task = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${task.id}`)).status).toBe('idle')
  return task
}

async function send(request: APIRequestContext, id: string, prompt: string): Promise<void> {
  expect((await request.post(`/api/tasks/${id}/messages`, { data: { prompt } })).ok()).toBe(true)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
}

const workersOf = async (request: APIRequestContext, id: string) =>
  (await apiData<Task[]>(request, '/tasks')).filter((task) => task.delegated_by === id)

test('Workers is off by default; on, the agent starts a worker; at Seti control Off it is disabled', async ({
  page,
  request,
}) => {
  const lead = await startAgent(request, unique('Lead'))
  expect(lead.workers).toBe(false)
  await page.goto(`/#agents/${lead.id}`)
  await send(request, lead.id, setiPrompt('start_task', { prompt: 'Say hi' }))
  await expect(transcript(page)).toContainText(NO_SETI_TOOLS)
  expect(await workersOf(request, lead.id)).toEqual([])

  await openAgentSettings(page, 'Access')
  await page.getByRole('button', { name: 'Edit access' }).click()
  const access = page.getByRole('dialog', { name: /^Access of / })
  const row = access.getByRole('region', { name: 'Workers' })
  const toggle = row.getByRole('switch', { name: 'Workers' })
  const control = access.getByRole('region', { name: 'Seti control' })
  await expect(toggle).not.toBeChecked()
  await expect(row).toContainText("Uses its runtime's own subagents")
  await expect(control).toContainText(STARTS_NONE_WORKERS_OFF)
  await page.screenshot({ path: test.info().outputPath('workers-off.png') })
  await toggle.click()
  await expect(toasts(page).filter({ hasText: 'Applies from the next turn' })).toBeVisible()
  await expect(toggle).toBeChecked()
  await expect(row).toContainText('Starts its own Seti agents, within the caps')
  await expect(control).not.toContainText(STARTS_NONE_WORKERS_OFF)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${lead.id}`)).workers).toBe(true)
  await page.screenshot({ path: test.info().outputPath('workers-on.png') })

  const levels = control.getByRole('group', { name: 'Seti control level' })
  await levels.getByRole('button', { name: 'Full' }).click()
  await expect(levels.getByRole('button', { name: 'Full' })).toHaveAttribute('aria-pressed', 'true')
  await expect(control).not.toContainText(STARTS_NONE_WORKERS_OFF)
  await levels.getByRole('button', { name: 'Off' }).click()
  await expect(toggle).toBeDisabled()
  await expect(row).toContainText('Workers need Seti control Self or Full')
  await levels.getByRole('button', { name: 'Self' }).click()
  await expect(toggle).toBeEnabled()
  await page.keyboard.press('Escape')

  await send(request, lead.id, setiPrompt('start_task', { prompt: 'Say hi', title: unique('Worker') }))
  await expect.poll(async () => (await workersOf(request, lead.id)).length).toBe(1)
  await expect(transcript(page)).toContainText('Workers on from the next turn')

  const [worker] = await workersOf(request, lead.id)
  await page.goto(`/#agents/${worker?.id ?? ''}`)
  await openAgentSettings(page, 'Access')
  await page.getByRole('button', { name: 'Edit access' }).click()
  const workerAccess = page.getByRole('dialog', { name: /^Access of / })
  const workerRow = workerAccess.getByRole('region', { name: 'Workers' })
  await expect(workerRow).toContainText(WORKER_STARTS_NONE)
  await expect(workerRow.getByRole('switch', { name: 'Workers' })).toBeDisabled()
  await expect(workerAccess.getByRole('region', { name: 'Seti control' })).toContainText(WORKER_STARTS_NONE)
})
