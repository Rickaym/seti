import { randomUUID } from 'node:crypto'
import type { Task } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { startCalm } from './support/calm-layout.js'
import { codexOff } from './support/codex.js'
import { continueOnPicker, openModelMenu, runtimeMovePicker, seedIdleCodexAgent } from './support/continue-on.js'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { SESSION_PROMPT } from './support/fake-claude.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { transcript } from './support/restart.js'
import { closeList, groupNames, openList, pickOption } from './support/select.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('in the classic layout a Codex agent continues on Claude Code from its settings, keeping its conversation', async ({
  page,
  request,
}) => {
  const title = unique('Move me')
  const id = await seedIdleCodexAgent(title)
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page)
  const picker = continueOnPicker(page)
  await expect(picker).toHaveText('Continue on')
  expect(await groupNames(await openList(picker))).toEqual(['Claude Code'])
  await closeList(page)
  await pickOption(picker, 'Default model')

  const dialog = page.getByRole('dialog', { name: 'Continue on Claude Code' })
  await expect(dialog).toContainText('The conversation stays here.')
  await expect(dialog).toContainText('gets a brief of its work with its next message')
  await expect(dialog).toContainText('Background shells, processes and subagents end, and so does Bypass.')
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(toasts(page).filter({ hasText: 'Continues on Claude Code' })).toBeVisible()
  await expect(transcript(page)).toContainText('Continued on Claude Code. The conversation stays here')
  const moved = await apiData<Task>(request, `/tasks/${id}`)
  expect(moved).toMatchObject({ title, runtime: 'claude', requested_model: null })

  const main = page.getByRole('main')
  await main.getByRole('combobox', { name: 'Reply' }).fill(`Now, ${SESSION_PROMPT}?`)
  await main.getByRole('combobox', { name: 'Reply' }).press('Enter')
  await expect(transcript(page)).toContainText('resumed none')
})

test('in the classic layout a Claude Code agent shows no picker while no other runtime is on', async ({
  page,
  request,
}) => {
  await codexOff(request)
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique('Only Claude'), paths.checkout, new Date().toISOString())
  await db.close()
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page)
  await expect(page.getByRole('button', { name: 'Restart session' })).toBeVisible()
  await expect(continueOnPicker(page)).toHaveCount(0)
})

test('in the Calm layout the model menu moves a Codex agent to Claude Code, and settings offer no picker', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const id = await seedIdleCodexAgent(unique('Calm move'))
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page)
  await expect(page.getByRole('button', { name: 'Restart session' })).toBeVisible()
  await expect(continueOnPicker(page)).toHaveCount(0)
  await page.keyboard.press('Escape')

  const menu = await openModelMenu(page)
  await expect(menu).toContainText('Codex')
  await expect(menu).toContainText('Moves the agent, with a brief of its work')
  const picker = runtimeMovePicker(menu)
  expect(await groupNames(await openList(picker))).toEqual(['Claude Code'])
  await closeList(page)
  await pickOption(picker, 'Default model')
  const dialog = page.getByRole('dialog', { name: 'Continue on Claude Code' })
  await expect(dialog).toContainText('Background shells, processes and subagents end, and so does Bypass.')
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(toasts(page).filter({ hasText: 'Continues on Claude Code' })).toBeVisible()
  await expect(menu).toHaveCount(0)
  await expect(transcript(page)).toContainText('Continued on Claude Code')
  expect(await apiData<Task>(request, `/tasks/${id}`)).toMatchObject({ runtime: 'claude' })
})

test('in the Calm layout the model pill opens the session settings while no other runtime is on', async ({
  page,
  request,
}) => {
  await codexOff(request)
  await startCalm(page)
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique('Calm only Claude'), paths.checkout, new Date().toISOString())
  await db.close()
  await page.goto(`/#agents/${id}`)
  await page
    .getByRole('main')
    .getByTestId('message-box')
    .getByRole('button', { name: /^Model: / })
    .click()
  await expect(page.getByRole('dialog', { name: 'Model' })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Session', exact: true })).toHaveAttribute('aria-selected', 'true')
})
