import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { CALM_CHAT, messageBox, seedCalmChat } from './support/calm-chat.js'
import { startCalm, tokenColour } from './support/calm-layout.js'
import { CALM_NOTICES, seedCalmNotices } from './support/calm-notices.js'
import { paths } from './support/env.js'
import { planPrompt } from './support/fake-steps.js'
import { expect, test, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const transcript = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })
const group = (page: Page) => transcript(page).getByTestId('tool-group').first()

test('with the Calm layout off tool calls keep their rule and edits their input', async ({ page }) => {
  const id = await seedCalmChat(unique('Classic lines'))
  await page.goto(`/#agents/${id}`)
  await expect(group(page)).toHaveCSS('border-left-width', '2px')
  await group(page).getByRole('button').first().click()
  await expect(transcript(page).getByText('Edited src/routes/orders.ts')).toHaveCount(0)
  await transcript(page).locator('details').filter({ hasText: 'Edit' }).locator('summary').click()
  await expect(transcript(page).getByTestId('edit-diff')).toHaveCount(0)
})

test('Calm tool calls read as quiet sentences that open to their diff', async ({ page }) => {
  await startCalm(page)
  const id = await seedCalmChat(unique('Calm lines'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByText(CALM_CHAT.outro)).toBeVisible()
  await expect(group(page)).toHaveCSS('border-left-width', '0px')
  await expect(group(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await group(page).getByRole('button').first().click()
  await expect(transcript(page).getByText('Read src/routes/orders.ts')).toBeVisible()
  await expect(transcript(page).getByText('Ran pnpm test orders')).toBeVisible()
  const edit = transcript(page).locator('details').filter({ hasText: 'Edited src/routes/orders.ts' })
  await expect(edit.getByTestId('tool-summary')).toHaveText('+3 -2')
  await edit.locator('summary').click()
  const diff = edit.getByTestId('edit-diff')
  await expect(diff).toBeVisible()
  await expect(diff).toContainText('/work/api/src/routes/orders.ts')
  await expect(diff).toContainText('const query = pageQuery.parse(c.req.query())')
})

test('Calm notices are plain lines; only the failed call and the stopped turn take the failure colour', async ({
  page,
}) => {
  await startCalm(page)
  const id = await seedCalmNotices(unique('Calm notices'))
  await page.goto(`/#agents/${id}`)
  await expect(transcript(page).getByText(CALM_NOTICES.reply)).toBeVisible()
  const failure = await tokenColour(page, '--destructive')

  await expect(transcript(page).getByText(/^Compacted automatically/)).toBeVisible()
  const fallback = transcript(page).getByTestId('model-fallback-notice')
  await expect(fallback).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(fallback.locator('p').first()).not.toHaveCSS('color', failure)
  await expect(transcript(page).getByRole('button', { name: 'Allow host' })).toBeVisible()
  await expect(transcript(page).getByText(`Ran ${CALM_NOTICES.failedCommand}`)).toHaveCSS('color', failure)

  const card = transcript(page).getByTestId('subtask-card')
  await expect(card).toContainText(CALM_NOTICES.subagent)
  await expect(card.locator('[data-subtask-status]')).toHaveText('done')
  await expect(card.locator('[data-subtask-status] [data-glyph="complete"]')).not.toHaveCSS('color', failure)

  const stopped = page.getByRole('region', { name: 'Turn failed' })
  await expect(stopped.getByRole('button', { name: 'Retry turn' })).toBeVisible()
  await expect(stopped).toHaveCSS('border-top-left-radius', '16px')
})

test('the Calm plan sits over the message box as segments, the step count and the step under way', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const gate = fs.mkdtempSync(path.join(paths.root, 'calm-plan-gate-'))
  const response = await request.post('/api/tasks', {
    data: { title: unique('Calm plan'), prompt: planPrompt(gate), sandbox: false },
  })
  expect(response.ok()).toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await page.goto(`/#agents/${id}`)
  const strip = page.getByRole('main').getByTestId('todo-strip')
  await expect(strip.getByTestId('plan-step')).toHaveText('1 of 3')
  await expect(strip).toContainText('Reading the code')
  const stripBox = await strip.boundingBox()
  const box = await messageBox(page).boundingBox()
  const pane = await transcript(page).boundingBox()
  expect((stripBox?.y ?? 0) + (stripBox?.height ?? 0)).toBeLessThanOrEqual((box?.y ?? 0) + 1)
  expect(stripBox?.y ?? 0).toBeGreaterThan((pane?.y ?? 0) + (pane?.height ?? 0) - 1)

  const toggle = strip.getByRole('button', { name: /^Todos: / })
  await toggle.click()
  await expect(page.getByRole('dialog', { name: 'Plan' }).getByTestId('todo-row')).toHaveText([
    'Reading the code',
    'Fix the bug',
    'Run the tests',
  ])
  expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
})
