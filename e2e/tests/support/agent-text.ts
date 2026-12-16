import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { openSeedDb } from './db.js'
import { setiPrompt } from './fake-claude.js'
import { PUSH_PROMPT } from './fake-question.js'
import { apiData, expect, unique } from './fixtures.js'
import { askingAgent } from './questions.js'
import { notice, phoneLayout, showNotices } from './request-notices.js'

const STATUS = 'waiting on **CI** for the `api` suite'
const PROMPT = 'Should I push **the fix** to `main` now?'

/** Bold and code drawn in the element, and no Markdown mark left in its text. */
async function expectDrawn(line: Locator, bold: string, code: string): Promise<void> {
  await expect(line.locator('strong')).toHaveText(bold)
  await expect(line.locator('code')).toHaveText(code)
  expect(await line.innerText()).not.toMatch(/[*`]/)
}

/** A status line the agent wrote with marks shows them drawn on its row. */
export async function statusLineDrawsMarkdown(page: Page, request: APIRequestContext): Promise<string> {
  const response = await request.post('/api/tasks', {
    data: { title: unique('Marked status'), prompt: 'Say hello', sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
  const prompt = setiPrompt('set_status', { text: STATUS }, { hold: true })
  expect((await request.post(`/api/tasks/${id}/messages`, { data: { prompt } })).ok()).toBe(true)
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status_line).toBe(STATUS)

  await page.goto('/#agents')
  await expectDrawn(page.locator(`[data-task-id="${id}"]`).getByTestId('status-line'), 'CI', 'api')
  expect((await request.post(`/api/tasks/${id}/stop`, { data: {} })).ok()).toBe(true)
  return id
}

/** A question's notification draws the agent's marks in its title, on a phone in the bar too. */
export async function questionTitleDrawsMarkdown(page: Page, request: APIRequestContext): Promise<string> {
  await page.goto('/#settings')
  const agent = await askingAgent(request, 'Marked asker', PUSH_PROMPT)
  const db = openSeedDb()
  await db.run('UPDATE question SET prompt = ? WHERE task_id = ?', PROMPT, agent.id)
  await db.close()
  if (phoneLayout(page)) {
    await expectDrawn(page.locator('[data-notice-bar]'), 'the fix', 'main')
  }
  await showNotices(page)
  const card = notice(page, 'Question', agent.title)
  await expectDrawn(card.locator('[data-markdown-text]'), 'the fix', 'main')
  await expect(
    card.getByRole('button', { name: `Open ${agent.title}: Should I push the fix to main now?` }),
  ).toBeVisible()
  return agent.id
}
