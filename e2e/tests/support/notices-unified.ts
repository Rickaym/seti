import type { APIRequestContext, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { openSeedDb } from './db.js'
import { FAIL_PROMPT } from './fake-claude.js'
import { COMMAND_PROMPT } from './fake-permission.js'
import { PUSH_PROMPT, PUSH_QUESTION } from './fake-question.js'
import { apiData, expect, toasts, unique } from './fixtures.js'
import { needsYouList, agentList } from './frame.js'
import { askingAgent, lastReply } from './questions.js'
import { BENIGN_COMMAND, expectClearOfComposers, notice, notices, phoneLayout, showNotices } from './request-notices.js'
import { startIdleAgent } from './terminal.js'
import { createWorkspace, elsewhereCount, switchWorkspace, workspaceSwitcher } from './workspaces.js'

const needsYou = (page: Page) => needsYouList(page)

/** Starts a fake agent in the workspace whose Bash call waits on the user. */
async function askingIn(request: APIRequestContext, workspaceId: string): Promise<Task> {
  const response = await request.post('/api/tasks', {
    data: {
      title: unique('Elsewhere asker'),
      prompt: `Please ${COMMAND_PROMPT} ${BENIGN_COMMAND}`,
      sandbox: false,
      workspace_id: workspaceId,
    },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).toMatch(/^Asks to use Bash/)
  return apiData<Task>(request, `/tasks/${id}`)
}

/**
 * A request in another workspace raises no notification and no Needs you entry here, only a quiet
 * count on the switcher; switching there shows both. Returns the agent it started.
 */
export async function requestWaitsInItsWorkspace(page: Page, request: APIRequestContext): Promise<string> {
  const tag = unique('scope')
  const a = await createWorkspace(request, `Asks A ${tag}`)
  const b = await createWorkspace(request, `Asks B ${tag}`)
  await page.goto('/#agents')
  await switchWorkspace(page, b.name)
  const agent = await askingIn(request, a.id)

  await expect(elsewhereCount(page)).toHaveText(/^\d+$/)
  await expect(workspaceSwitcher(page).locator('[data-needs-you-elsewhere]')).not.toHaveClass(/destructive/)
  await expect(notice(page, 'Permission', agent.title)).toHaveCount(0)
  await expect(agentList(page).locator(`[data-task-id="${agent.id}"]`)).toHaveCount(0)

  await switchWorkspace(page, a.name)
  await expect(needsYou(page)).toContainText(agent.title)
  await showNotices(page)
  await expect(notice(page, 'Permission', agent.title)).toBeVisible()
  return agent.id
}

/** A free-text question takes its answer from the notification's field, and the agent goes on. */
export async function answersFreeTextFromNotice(page: Page, request: APIRequestContext): Promise<string> {
  await page.goto('/#settings')
  const agent = await askingAgent(request, 'Free text asker', PUSH_PROMPT)
  const db = openSeedDb()
  await db.run(`UPDATE question SET options = '[]' WHERE task_id = ?`, agent.id)
  await db.close()

  await showNotices(page)
  const card = notice(page, 'Question', agent.title)
  const field = card.getByRole('textbox', { name: `Answer: ${agent.title}` })
  await field.fill('After the tests pass')
  await expect(card.getByRole('button', { name: `Send: ${agent.title}` })).toHaveAttribute('aria-disabled', 'false')
  await expectClearOfComposers(page)
  await field.press('Enter')
  await expect.poll(async () => lastReply(request, agent.id)).toContain(`${PUSH_QUESTION} After the tests pass`)
  return agent.id
}

async function sendAndFinish(request: APIRequestContext, id: string): Promise<void> {
  const before = (await apiData<Task>(request, `/tasks/${id}`)).updated_at
  const sent = await request.post(`/api/tasks/${id}/messages`, { data: { prompt: 'Say hello again' } })
  expect(sent.ok(), 'POST messages').toBe(true)
  await expect
    .poll(async () => {
      const task = await apiData<Task>(request, `/tasks/${id}`)
      return task.status === 'idle' && task.updated_at !== before
    })
    .toBe(true)
}

/** A finished turn notifies with Open only while its agent is out of view. */
export async function finishedOnlyOutOfView(page: Page, request: APIRequestContext): Promise<string> {
  const title = unique('Finisher')
  const id = await startIdleAgent(request, title)
  await page.goto(`/#agents/${id}`)
  await sendAndFinish(request, id)
  await expect(notices(page).locator('[data-notice="toast"]').filter({ hasText: title })).toHaveCount(0)

  await page.goto('/#context')
  await sendAndFinish(request, id)
  const finished = toasts(page).filter({ hasText: title })
  await expect(finished).toBeVisible()
  await expect(finished).toContainText('Finished')
  await finished.getByRole('button', { name: 'Open' }).click()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}$`))
  await expect(finished).toHaveCount(0)
  return id
}

/** A failure of the agent stays in the one notification look until dismissed. */
export async function failureStaysUntilDismissed(page: Page, request: APIRequestContext): Promise<string> {
  await page.clock.install()
  await page.goto('/#context')
  const title = unique('Failer')
  const response = await request.post('/api/tasks', {
    data: { title, prompt: `Please ${FAIL_PROMPT} rate limit reached ${title}`, sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  const phone = phoneLayout(page)
  const failure = (phone ? page.locator('[data-notice-bar]') : toasts(page)).filter({ hasText: title })
  await expect(failure).toBeVisible()
  await expect(failure).toHaveAttribute('data-notice-tone', 'failure')
  if (phone) {
    await showNotices(page)
    const sheet = page.getByRole('dialog', { name: 'Notifications' })
    await expect(sheet.getByRole('button', { name: 'Retry' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
  } else {
    await expect(failure.getByRole('button', { name: 'Retry' })).toBeVisible()
  }
  await page.clock.fastForward(10_000)
  await expect(failure).toBeVisible()
  await failure.getByRole('button', { name: 'Dismiss' }).click()
  await expect(failure).toHaveCount(0)
  return id
}
