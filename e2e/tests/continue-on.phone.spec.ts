import type { Task } from '@seti/shared'
import { codexOff, codexReady } from './support/codex.js'
import { modelGroupNames, openModelMenu, seedIdleClaudeAgent, seedIdleCodexAgent } from './support/continue-on.js'
import { apiData, expect, test, toasts, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { transcript } from './support/restart.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the model menu moves the agent on a phone', async ({ page }) => {
  const id = await seedIdleCodexAgent(unique('Calm move on a phone'))
  await page.goto(`/#agents/${id}`)
  const menu = await openModelMenu(page, true)
  const pick = menu.getByRole('menuitemcheckbox', { name: 'Default model' })
  await expectTouchTarget(pick)
  await expectTouchTarget(menu.getByRole('menuitem', { name: 'Session settings' }))
  await expectFitsPhone(page, 'the model menu')
  await pick.tap()
  const dialog = page.getByRole('dialog', { name: 'Continue on Claude Code' })
  await expect(dialog).toContainText('The conversation stays here.')
  await dialog.getByRole('button', { name: 'Move', exact: true }).tap()
  await expect(toasts(page).filter({ hasText: 'Continues on Claude Code' })).toBeVisible()
  await expect(transcript(page)).toContainText('Continued on Claude Code')
})

test('the model menu switches the model on its own runtime on a phone', async ({ page, request }) => {
  await codexReady(request)
  try {
    const id = await seedIdleClaudeAgent(unique('Calm switch on a phone'), 'sonnet')
    await page.goto(`/#agents/${id}`)
    const menu = await openModelMenu(page, true)
    expect(await modelGroupNames(menu)).toEqual(['Claude Code', 'Codex'])
    const current = menu.getByRole('menuitemcheckbox', { name: 'Sonnet' })
    await expect(current).toBeChecked()
    await expectTouchTarget(current)
    await expectFitsPhone(page, 'the model menu with two runtimes')
    const last = menu.getByRole('menuitem', { name: 'Session settings' })
    await last.scrollIntoViewIfNeeded()
    await expectTouchTarget(last)
    await menu.getByRole('menuitemcheckbox', { name: 'Haiku' }).tap()
    const dialog = page.getByRole('dialog', { name: 'Switch model' })
    await dialog.getByRole('button', { name: 'Switch', exact: true }).tap()
    await expect(toasts(page).filter({ hasText: 'Switched to haiku' })).toBeVisible()
    await expect(transcript(page)).toContainText('Session restarted on haiku')
    expect(await apiData<Task>(request, `/tasks/${id}`)).toMatchObject({ runtime: 'claude', requested_model: 'haiku' })
  } finally {
    await codexOff(request)
  }
})
