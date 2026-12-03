import type { Locator, Page } from '@playwright/test'
import type { WorkspaceEntry } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { screenOf, terminalButton, terminalIn, tileIn, typedInput } from './support/terminal.js'
import { addRunbook, clearRunbook, runbookIn } from './support/text-pad.js'

const CHORD = 'Control+Shift+Y'

test.beforeEach(async ({ request }) => {
  const [main] = await apiData<WorkspaceEntry[]>(request, '/workspaces')
  const empty = { layout: { panels: [], locked: false } }
  expect((await request.put(`/api/mods/grid/layouts/${main?.id ?? ''}`, { data: empty })).ok()).toBe(true)
})

test.afterEach(async ({ request }) => {
  await clearRunbook(request)
})

/** Presses the chord where focus is now, and closes the runbook it opened. */
async function opensRunbook(page: Page, where: string): Promise<void> {
  await page.keyboard.press(CHORD)
  await expect(runbookIn(page).getByRole('combobox'), where).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(runbookIn(page)).toHaveCount(0)
}

/** Waits until the pad mod's UI half runs, which binds the chord. */
async function padReady(page: Page): Promise<void> {
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('button', { name: 'Pad' })).toBeVisible()
}

async function shellReady(scope: Locator): Promise<Locator> {
  await expect(scope.getByText('Connecting...')).toHaveCount(0)
  await expect(screenOf(scope)).toContainText('$ ')
  return scope.locator('.xterm-helper-textarea')
}

test('Ctrl+Shift+Y opens the runbook with nothing focused, in a text field, in the chat box and in a terminal', async ({
  page,
  request,
}) => {
  const created = await request.post('/api/tasks', { data: { title: 'Reach', prompt: 'hi', sandbox: false } })
  expect(created.ok()).toBe(true)
  const { id } = ((await created.json()) as { data: { id: string } }).data
  await page.goto('/#settings')
  await padReady(page)
  await opensRunbook(page, 'nothing focused')
  await page.getByRole('textbox', { name: 'Your name' }).focus()
  await opensRunbook(page, 'a settings field')

  await page.goto(`/#agents/${id}`)
  const reply = page.getByRole('combobox', { name: 'Reply' })
  await reply.fill('draft')
  await opensRunbook(page, 'the chat box')
  await expect(reply, 'the chat box keeps its text').toHaveValue('draft')

  const sent = typedInput(page)
  await terminalButton(page).click()
  const input = await shellReady(terminalIn(page))
  await input.focus()
  await opensRunbook(page, 'a terminal')
  expect(sent, 'the shell never got the chord').toEqual([])
})

test.describe('on a Mac', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.4 Safari/605.1.15',
  })

  test('Cmd+Shift+Y opens the runbook from a terminal, where an Option chord would type a character', async ({
    page,
  }) => {
    await page.goto('/#settings')
    await padReady(page)
    await terminalButton(page).click()
    await (await shellReady(terminalIn(page))).focus()
    await page.keyboard.press('Meta+Shift+Y')
    await expect(runbookIn(page).getByRole('combobox')).toBeFocused()
  })
})

test('a grid terminal panel has the Runbook icon and Find, and the chord pastes into the focused panel', async ({
  page,
  request,
}) => {
  await addRunbook(request, [{ command: 'echo grid-$((5+5))', title: 'Grid sum' }])
  await page.goto('/#agents')
  await page.getByRole('button', { name: 'Grid', exact: true }).click()
  await terminalButton(page).click()
  const tile = tileIn(page)
  const input = await shellReady(tile)

  const button = tile.getByRole('button', { name: 'Runbook' })
  await expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+Shift+Y')
  await button.click()
  await page.keyboard.press('Enter')
  await expect(runbookIn(page)).toHaveCount(0)
  await expect(screenOf(tile)).toContainText('echo grid-$((5+5))')
  await expect(input).toBeFocused()
  await page.keyboard.press('Control+u')

  await opensRunbook(page, 'a grid terminal')
  await tile.getByRole('button', { name: 'More terminal actions' }).click()
  await page.getByRole('menuitem', { name: 'Find' }).click()
  await expect(tile.getByRole('searchbox', { name: 'Find in terminal' })).toBeFocused()
})
