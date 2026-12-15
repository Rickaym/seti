import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Task } from '@seti/shared'
import { awayWhile, briefToast } from './attention.js'
import { LONG_MARKDOWN_PROMPT, MARKDOWN_PROMPT } from './fake-replies.js'
import { apiData, expect, test, toasts, unique } from './fixtures.js'
import { phoneLayout, showNotices } from './request-notices.js'
import { startIdleAgent } from './terminal.js'

/** Sends the agent a prompt and waits for the turn it starts to end. */
async function finishWith(request: APIRequestContext, id: string, prompt: string): Promise<void> {
  const before = (await apiData<Task>(request, `/tasks/${id}`)).updated_at
  const sent = await request.post(`/api/tasks/${id}/messages`, { data: { prompt: `Please ${prompt}` } })
  expect(sent.ok(), 'POST messages').toBe(true)
  await expect
    .poll(async () => {
      const task = await apiData<Task>(request, `/tasks/${id}`)
      return task.status === 'idle' && task.updated_at !== before
    })
    .toBe(true)
}

/** The closing line's Markdown drawn: bold, code, and the link's text with no mark left over. */
async function expectDrawn(line: Locator, links: boolean): Promise<void> {
  await expect(line.locator('strong')).toHaveText('Shipped')
  await expect(line.locator('code')).toHaveText('notice-fix')
  await expect(line).toContainText('see the PR')
  const link = line.getByRole('link', { name: 'the PR' })
  if (links) {
    await expect(link).toHaveAttribute('href', 'https://example.com/pull/7')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', /noopener/)
  } else {
    await expect(link).toHaveCount(0)
  }
  expect(await line.innerText()).not.toMatch(/\*|`|\]\(/)
}

/** A closing line cut by what it shows: its bold stays bold, and no mark is left open. */
async function expectCut(line: Locator): Promise<void> {
  await expect(line.locator('strong')).toContainText('a long bold closing phrase')
  const text = await line.innerText()
  expect(text).toContain('\u2026')
  expect(text).not.toContain('*')
}

/** A Finished notice draws its agent's Markdown, and a cut one shows no stray marks. */
export async function finishedNoticeDrawsMarkdown(page: Page, request: APIRequestContext): Promise<string[]> {
  const title = unique('Markdown closer')
  const long = unique('Long closer')
  const ids = [await startIdleAgent(request, title), await startIdleAgent(request, long)]
  await page.goto('/#context')
  await expect(page.getByRole('main')).toBeVisible()
  await finishWith(request, ids[0] ?? '', MARKDOWN_PROMPT)
  const notice = toasts(page).filter({ hasText: title })
  await expectDrawn(notice.locator('[data-notice-markdown]'), true)
  await finishWith(request, ids[1] ?? '', LONG_MARKDOWN_PROMPT)
  await expectCut(toasts(page).filter({ hasText: long }).locator('[data-notice-markdown]'))
  await page.locator('[data-notice-stack]').screenshot({ path: test.info().outputPath('notices.png') })
  return ids
}

/** On a phone, the brief after an absence draws each agent's Markdown in its line. */
export async function briefDrawsMarkdown(page: Page, request: APIRequestContext): Promise<string[]> {
  const title = unique('Markdown brief')
  const long = unique('Long brief')
  const ids = [await startIdleAgent(request, title), await startIdleAgent(request, long)]
  await page.goto('/#agents')
  await expect(page.getByRole('main')).toBeVisible()
  await awayWhile(page, async () => {
    await finishWith(request, ids[0] ?? '', MARKDOWN_PROMPT)
    await finishWith(request, ids[1] ?? '', LONG_MARKDOWN_PROMPT)
  })
  const brief = briefToast(page)
  if (phoneLayout(page)) {
    await expect(page.locator('[data-notice-bar]')).toBeVisible({ timeout: 15_000 })
    expect(await page.locator('[data-notice-bar]').innerText()).not.toContain('**')
    await showNotices(page)
  }
  await expect(brief).toBeVisible({ timeout: 15_000 })
  await expectDrawn(brief.getByRole('button').filter({ hasText: title }), false)
  await expectCut(brief.getByRole('button').filter({ hasText: long }))
  await brief.screenshot({ path: test.info().outputPath('brief.png') })
  return ids
}
