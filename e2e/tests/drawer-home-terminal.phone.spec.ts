import type { Page } from '@playwright/test'
import type { Task, TerminalStatus } from '@seti/shared'
import { agentPanel, expectTab, panelTab, terminalTabs } from './support/calm-panel.js'
import { paths } from './support/env.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { run, screenOf, startIdleAgent, stopAllTerminals } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

/** Opens the agent's panel sheet from More, then its Terminal tab. */
async function openDrawerTerminal(page: Page, id: string): Promise<void> {
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button', { name: 'Files' }).tap()
  await panelTab(page, 'Terminal').tap()
  await expectTab(page, 'Terminal')
}

test("on a phone Home in an agent's Terminal tab runs in the home folder and stays across agents", async ({
  page,
  request,
}) => {
  const first = unique('Phone drawer first')
  const firstId = await startIdleAgent(request, first)
  const secondId = await startIdleAgent(request, unique('Phone drawer second'))
  const { cwd } = await apiData<Task>(request, `/tasks/${firstId}`)
  await openDrawerTerminal(page, firstId)
  const panel = agentPanel(page)
  await expect(terminalTabs(page)).toHaveText([first])
  const home = panel.getByRole('button', { name: 'Home', exact: true })
  await expectTouchTarget(home)
  await expectTouchTarget(panel.getByRole('button', { name: 'New', exact: true }))
  await expectTouchTarget(panel.getByRole('button', { name: 'Close terminal' }))
  await home.tap()
  await expect(terminalTabs(page)).toHaveText([first, 'Home'])
  await expectTouchTarget(terminalTabs(page).nth(1))
  await expect(panel.getByRole('toolbar', { name: 'Terminal keys' })).toBeVisible()
  await run(panel, 'echo "at:$(pwd):"')
  await expect(screenOf(panel)).toContainText(`at:${paths.home}:`)
  await expect(panel.getByTestId('terminal-place')).toContainText('Home folder')
  await expect(panel.getByTestId('terminal-place')).not.toContainText(first)

  await terminalTabs(page).first().tap()
  await run(panel, 'echo "at:$(pwd):"')
  await expect(screenOf(panel)).toContainText(`at:${cwd}:`)
  await terminalTabs(page).nth(1).tap()
  await expect(screenOf(panel)).toContainText(`at:${paths.home}:`)
  await expectFitsPhone(page, "the agent's Terminal tab")

  await panel.getByRole('button', { name: 'Back to the chat' }).tap()
  await openDrawerTerminal(page, secondId)
  await expect(terminalTabs(page)).toHaveText(['Home'])
  await expect(terminalTabs(page).first()).toHaveAttribute('aria-selected', 'true')
  await expect(screenOf(panel)).toContainText(`at:${paths.home}:`)

  const archived = await request.post('/api/tasks/archive', { data: { task_ids: [firstId], remove_worktree: false } })
  expect(archived.ok(), 'archive the first agent').toBe(true)
  const shells = async () => (await apiData<TerminalStatus[]>(request, '/terminals')).map((shell) => shell.task_id)
  await expect.poll(shells).toEqual([null])
  await run(panel, 'echo still-$((2+3))')
  await expect(screenOf(panel)).toContainText('still-5')
  await panel.getByRole('button', { name: 'Close terminal' }).tap()
  await expect(terminalTabs(page)).toHaveCount(0)
  await expect.poll(shells).toEqual([])
})
