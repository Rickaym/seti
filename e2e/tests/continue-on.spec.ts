import type { Task } from '@seti/shared'
import { openAgentSettings } from './support/agent-settings.js'
import { codexOff, codexReady } from './support/codex.js'
import {
  continueOnPicker,
  modelGroupNames,
  openModelMenu,
  seedIdleClaudeAgent,
  seedIdleCodexAgent,
} from './support/continue-on.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { transcript } from './support/restart.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the model menu moves a Codex agent to Claude Code, and settings offer no picker', async ({ page, request }) => {
  const id = await seedIdleCodexAgent(unique('Calm move'))
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page)
  await expect(page.getByRole('button', { name: 'Restart session' })).toBeVisible()
  await expect(continueOnPicker(page)).toHaveCount(0)
  await page.keyboard.press('Escape')

  const menu = await openModelMenu(page)
  await expect(menu.getByRole('group')).toHaveAccessibleName('Claude Code')
  await expect(menu.getByRole('menuitem', { name: 'Session settings' })).toBeVisible()
  await menu.getByRole('menuitemcheckbox', { name: 'Default model' }).click()
  const dialog = page.getByRole('dialog', { name: 'Continue on Claude Code' })
  await expect(dialog).toContainText('Background shells, processes and subagents end, and so does Bypass.')
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(toasts(page).filter({ hasText: 'Continues on Claude Code' })).toBeVisible()
  await expect(menu).toHaveCount(0)
  await expect(transcript(page)).toContainText('Continued on Claude Code')
  expect(await apiData<Task>(request, `/tasks/${id}`)).toMatchObject({ runtime: 'claude' })
})

test('the model menu lists its own runtime first and switches its model there with a restart', async ({
  page,
  request,
}) => {
  await codexReady(request)
  try {
    const id = await seedIdleClaudeAgent(unique('Calm switch'), 'sonnet')
    await page.goto(`/#agents/${id}`)
    const menu = await openModelMenu(page)
    expect(await modelGroupNames(menu)).toEqual(['Claude Code', 'Codex'])
    await expect(menu.getByRole('menuitemcheckbox', { name: 'Sonnet' })).toBeChecked()
    await expect(menu.getByRole('menuitemcheckbox', { name: 'Opus' })).not.toBeChecked()

    await menu.getByRole('menuitemcheckbox', { name: 'gpt-5.5' }).click()
    const move = page.getByRole('dialog', { name: 'Continue on Codex' })
    await expect(move).toContainText('and so does Bypass')
    await move.getByRole('button', { name: 'Cancel' }).click()
    await expect(move).toHaveCount(0)

    await (await openModelMenu(page)).getByRole('menuitemcheckbox', { name: 'Opus' }).click()
    const dialog = page.getByRole('dialog', { name: 'Switch model' })
    await expect(dialog).toContainText('The conversation is kept.')
    await expect(dialog).toContainText('Background shells, processes and subagents it started end')
    await expect(dialog).not.toContainText('Bypass')
    await dialog.getByRole('button', { name: 'Switch', exact: true }).click()
    await expect(toasts(page).filter({ hasText: 'Switched to opus' })).toBeVisible()
    await expect(transcript(page)).toContainText('Session restarted on opus')
    expect(await apiData<Task>(request, `/tasks/${id}`)).toMatchObject({ runtime: 'claude', requested_model: 'opus' })
    const again = await openModelMenu(page)
    await expect(again.getByRole('menuitemcheckbox', { name: 'Opus' })).toBeChecked()
  } finally {
    await codexOff(request)
  }
})

test('with only Claude Code on, the model menu lists its models with the current one checked', async ({
  page,
  request,
}) => {
  await codexOff(request)
  const id = await seedIdleClaudeAgent(unique('Calm only Claude'), 'haiku')
  await page.goto(`/#agents/${id}`)
  const menu = await openModelMenu(page)
  expect(await modelGroupNames(menu)).toEqual(['Claude Code'])
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Default model' })).not.toBeChecked()
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Haiku' })).toBeChecked()
  await menu.getByRole('menuitem', { name: 'Session settings' }).click()
  await expect(page.getByRole('tab', { name: 'Session', exact: true })).toHaveAttribute('aria-selected', 'true')
})
