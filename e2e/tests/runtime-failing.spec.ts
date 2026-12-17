import type { APIRequestContext, Page } from '@playwright/test'
import { openAgentSettings } from './support/agent-settings.js'
import { codexRegistry } from './support/codex-registry.js'
import { codexKey, codexOff, codexStandIn, PINNED_CODEX, seedCodexAgent } from './support/codex.js'
import { expect, test, toasts } from './support/fixtures.js'
import { openList } from './support/select.js'

test.use({ failureToasts: true })

const OLD = '0.1.0'
const REASON = `The program you named reports ${OLD}; this Seti needs ${PINNED_CODEX}`

/** Codex on with a program of the user's from before the pin moved, as after an upgrade. */
async function codexOnOldProgram(request: APIRequestContext): Promise<void> {
  const response = await request.put('/api/runtimes/codex', { data: { enabled: true, program: codexStandIn(OLD) } })
  expect(response.ok(), 'PUT /api/runtimes/codex').toBe(true)
  await codexKey(request)
}

const notice = (page: Page) => toasts(page).filter({ hasText: 'Codex cannot start' })
const card = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Codex' })

test('a runtime that is on but cannot start says why once, in the model list and in Settings', async ({
  page,
  request,
}) => {
  const registry = codexRegistry()
  await codexOff(request)
  try {
    await codexOnOldProgram(request)
    await page.goto('/#agents/new')
    await expect(notice(page)).toHaveCount(1)
    await expect(notice(page)).toContainText(REASON)
    await expect(notice(page)).toHaveAttribute('data-notice-tone', 'failure')
    await notice(page)
      .getByRole('button', { name: /Dismiss/ })
      .click()
    await page.reload()
    await expect(page.getByRole('main').getByRole('combobox', { name: 'Model' })).toBeVisible()
    await expect(notice(page), 'a dismissed notice stays dismissed').toHaveCount(0)

    const list = await openList(page.getByRole('main').getByRole('combobox', { name: 'Model' }))
    const codex = list.getByRole('group', { name: 'Codex' })
    await expect(codex.getByTestId('runtime-failing')).toHaveText(`Cannot start. ${REASON}.`)
    await codex.getByRole('option', { name: 'Settings' }).click()
    await expect(page).toHaveURL(/#settings\/runtimes$/)

    await expect(card(page).getByRole('heading', { name: 'Codex' }).locator('svg')).toHaveCount(1)
    for (const name of ['Claude Code', 'Gemini', 'Custom endpoints']) {
      const heading = page.getByRole('main').getByRole('region', { name }).getByRole('heading', { name })
      await expect(heading.locator('svg'), `${name} shows its mark`).toHaveCount(1)
    }
    await expect(card(page).getByTestId('codex-program-fix')).toContainText(REASON)
    await card(page).getByRole('button', { name: 'Change path' }).click()
    await expect(card(page).getByRole('textbox', { name: 'Own program' })).toBeFocused()

    registry.mode = 'hold'
    await card(page).getByRole('button', { name: "Seti's Codex" }).click()
    await expect(card(page).getByRole('status')).toHaveText('Installing')
    registry.release()
    await expect(card(page).getByRole('status')).toHaveText('Ready')
    await expect(card(page).getByRole('button', { name: /Advanced/ })).toContainText('Seti installs Codex')
  } finally {
    await codexOff(request)
  }
})

test('an agent on a runtime that cannot start reads why, in its model menu and its settings', async ({
  page,
  request,
}) => {
  await codexOff(request)
  const id = await seedCodexAgent('Codex on an old program')
  try {
    await codexOnOldProgram(request)
    await page.goto(`/#agents/${id}`)
    await notice(page)
      .getByRole('button', { name: /Dismiss/ })
      .click()

    await page.getByRole('button', { name: /^Model: / }).click()
    const menu = page.getByRole('menu', { name: 'Model' })
    const own = menu.getByRole('group').first()
    await expect(own).toHaveAccessibleName('Codex')
    await expect(own.getByTestId('runtime-failing')).toHaveText(`Cannot start. ${REASON}.`)
    await page.keyboard.press('Escape')

    const session = await openAgentSettings(page, 'Session')
    await expect(session.getByTestId('task-runtime')).toContainText('Codex')
    await expect(session.getByTestId('task-runtime').locator('svg')).toHaveCount(1)
    await expect(session.getByTestId('runtime-cannot-start')).toHaveText(`Cannot start: ${REASON}`)
    await expect(session.getByTestId('unoffered-model')).toHaveCount(0)
    await page.keyboard.press('Escape')
  } finally {
    await codexOff(request)
    await request.delete(`/api/tasks/${id}`)
  }
})
