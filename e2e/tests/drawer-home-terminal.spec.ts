import type { Page } from '@playwright/test'
import type { Task, TerminalStatus } from '@seti/shared'
import { agentHeader } from './support/calm-header.js'
import { agentPanel, expectTab, panelTab, terminalTabs } from './support/calm-panel.js'
import { drawingsIn, EXCALIDRAW_UNLOAD, seedDrawingAgent, withDrawMod } from './support/drawings.js'
import { paths } from './support/env.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { expectHint } from './support/hint.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { run, screenOf, startIdleAgent, stopAllTerminals } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, allowedConsoleErrors: [EXCALIDRAW_UNLOAD] })

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

const place = (page: Page) => agentPanel(page).getByTestId('terminal-place')

/** Opens the agent's Terminal tab from its header, or picks the tab when the panel shows already. */
async function openDrawerTerminal(page: Page, id: string): Promise<void> {
  await page.goto(`/#agents/${id}`)
  const button = agentHeader(page).getByRole('button', { name: 'Terminal', exact: true })
  const tab = panelTab(page, 'Terminal')
  await expect(button.or(tab).first()).toBeVisible()
  await ((await button.isVisible()) ? button : tab).click()
  await expectTab(page, 'Terminal')
}

test("Home in an agent's Terminal tab runs in the home folder, stays across agents and outlives the agent", async ({
  page,
  request,
}) => {
  const first = unique('Drawer first')
  const firstId = await startIdleAgent(request, first)
  const secondId = await startIdleAgent(request, unique('Drawer second'))
  const { cwd } = await apiData<Task>(request, `/tasks/${firstId}`)
  await openDrawerTerminal(page, firstId)
  const panel = agentPanel(page)
  await expect(terminalTabs(page)).toHaveText([first])
  await expect(place(page)).toContainText(first)

  await panel.getByRole('button', { name: 'Home', exact: true }).click()
  await expect(terminalTabs(page)).toHaveText([first, 'Home'])
  await expect(terminalTabs(page).nth(1)).toHaveAttribute('aria-selected', 'true')
  await expectHint(page, terminalTabs(page).nth(1), /outside every sandbox/u)
  await run(panel, 'echo "at:$(pwd):"')
  await expect(screenOf(panel)).toContainText(`at:${paths.home}:`)
  await expect(place(page)).toContainText('Home folder')
  await expect(place(page)).toContainText(paths.home)
  await expect(place(page)).not.toContainText(first)

  await terminalTabs(page).first().click()
  await run(panel, 'echo "at:$(pwd):"')
  await expect(screenOf(panel)).toContainText(`at:${cwd}:`)
  await expect(place(page)).toContainText(first)
  await terminalTabs(page).nth(1).click()
  await expect(screenOf(panel)).toContainText(`at:${paths.home}:`)

  await openDrawerTerminal(page, secondId)
  await expect(terminalTabs(page)).toHaveText(['Home'])
  await expect(terminalTabs(page).first()).toHaveAttribute('aria-selected', 'true')
  await expect(screenOf(panel)).toContainText(`at:${paths.home}:`)
  const shells = async () => apiData<TerminalStatus[]>(request, '/terminals')
  const home = (await shells()).find((shell) => shell.task_id === null)
  expect(home, 'the home shell runs').toBeDefined()

  const archived = await request.post('/api/tasks/archive', { data: { task_ids: [firstId], remove_worktree: false } })
  expect(archived.ok(), 'archive the first agent').toBe(true)
  await expect.poll(async () => (await shells()).map((shell) => shell.task_id)).toEqual([null])
  expect((await shells())[0]?.id).toBe(home?.id)
  await run(panel, 'echo still-$((2+3))')
  await expect(screenOf(panel)).toContainText('still-5')
  await panel.getByRole('button', { name: 'Close terminal' }).click()
  await expect(terminalTabs(page)).toHaveCount(0)
  await expect.poll(shells).toEqual([])
})

test("a mod chord in a home terminal on an agent's page runs with no agent", async ({ page, request }) => {
  const { id, dir } = await seedDrawingAgent()
  await withDrawMod(request, async () => {
    await openDrawerTerminal(page, id)
    const panel = agentPanel(page)
    await panel.getByRole('button', { name: 'Home', exact: true }).click()
    await expect(screenOf(panel)).toContainText('$ ')
    const before = drawingsIn(dir).length
    const picker = page.getByRole('dialog', { name: 'New drawing' })
    // The chord binds once the mod's UI half has loaded, which a slow machine takes a while for.
    await expect(async () => {
      await panel.locator('.xterm-helper-textarea').focus()
      await page.keyboard.press('Control+Shift+D')
      await expect(picker).toBeVisible({ timeout: 1000 })
    }).toPass()
    expect(drawingsIn(dir), 'nothing was drawn in the agent folder').toHaveLength(before)
    await page.keyboard.press('Escape')
    await expect(picker).toBeHidden()
    await panel.getByRole('button', { name: 'Close terminal' }).click()
    await expect(terminalTabs(page)).toHaveCount(1)
    await panel.getByRole('button', { name: 'Close terminal' }).click()
    await expect(terminalTabs(page)).toHaveCount(0)
  })
})
