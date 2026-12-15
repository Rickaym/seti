import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { AgentProcesses, Task, TerminalRef, TerminalStatus, WorkspaceEntry } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { agentHeader, moreRows } from './support/calm-header.js'
import { agentPanel, expectTab, terminalTabs } from './support/calm-panel.js'
import { newShell } from './support/drawer-terminal.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { sidebarButton } from './support/frame.js'
import { expectGridOn, openInGrid, toggleGrid } from './support/grid.js'
import { expectHint } from './support/hint.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  openHomeTerminal,
  openTerminalTab,
  run,
  runningTerminals,
  screenOf,
  screenRows,
  shellPid,
  shellRows,
  startIdleAgent,
  stopAllTerminals,
  terminalIn,
  tileIn,
  typedInput,
} from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

/**
 * Serves the terminal's font as one of other widths, as a machine whose fallback differs
 * would see it, and holds it until the terminal's socket brings output, as a slow network does.
 */
async function slowWiderFont(page: Page): Promise<void> {
  const seen: string[] = []
  page.on('request', (request) => {
    seen.push(request.url())
  })
  let output = Promise.resolve()
  page.on('websocket', (ws) => {
    if (ws.url().includes('/api/terminals/')) {
      output = new Promise((resolve) => {
        ws.on('framereceived', ({ payload }) => {
          if (typeof payload !== 'string') {
            resolve()
          }
        })
      })
    }
  })
  await page.route(/jetbrains-mono-latin-wght/u, async (route) => {
    await output
    const other = seen.find((url) => url.includes('instrument-sans-latin-wght'))
    await route.fulfill({ response: await route.fetch(other === undefined ? {} : { url: other }) })
  })
}

/** The terminal's rows as it shows them, without trailing blanks or empty rows at the end. */
async function shownRows(scope: Locator): Promise<string[]> {
  const rows = (await screenOf(scope).locator(':scope > div').allTextContents()).map((row) => row.trimEnd())
  while (rows.at(-1) === '') {
    rows.pop()
  }
  return rows
}

test("Ctrl+` opens the agent's Terminal tab with no shell, and a shell in its folder reattaches after a reload", async ({
  page,
  request,
}) => {
  const title = unique('Terminal')
  const id = await startIdleAgent(request, title)
  await slowWiderFont(page)
  await page.goto(`/#agents/${id}`)
  await expect(agentHeader(page).getByRole('heading', { name: title })).toBeVisible()
  await page.keyboard.press('Control+Backquote')
  await expectTab(page, 'Terminal')
  const terminal = terminalIn(page)
  await expect(terminal.getByText('No terminal is open.')).toBeVisible()
  await expect(terminalTabs(page)).toHaveCount(0)
  expect(await runningTerminals(request)).toEqual([])

  await newShell(page, terminal, 'This agent')
  await expect(terminalTabs(page)).toHaveText([title])
  await run(terminal, 'echo seti-drawer && pwd')
  await expect(screenOf(terminal)).toContainText(/echo seti-drawer.*seti-drawer/u)
  await expect(screenOf(terminal)).toContainText((await apiData<Task>(request, `/tasks/${id}`)).cwd)
  await expectHint(page, terminalTabs(page).first(), /^On this machine: \//u)
  const shells = async () => (await apiData<AgentProcesses>(request, `/tasks/${id}/processes`)).terminals
  await expect.poll(shells).toMatchObject([{ attached: true, sandboxed: false, shell: '/bin/bash' }])
  const [{ pid }] = (await shells()) as [TerminalStatus]
  await expect.poll(async () => (await shownRows(terminal)).at(-1)).toMatch(/\$$/u)
  const live = await shownRows(terminal)

  await page.reload()
  await openTerminalTab(page)
  await expect
    .poll(async () => shownRows(terminal), { message: 'the replay reads as the shell wrote it' })
    .toEqual(live)
  await expect.poll(async () => (await shells())[0]).toMatchObject({ pid, attached: true })

  await sidebarButton(page, 'Settings').click()
  await expect(terminal).toHaveCount(0)
  await page.keyboard.press('Control+Backquote')
  await expect(terminal).toHaveCount(0)
  await page.goto(`/#agents/${id}`)
  await expectTab(page, 'Terminal')
  await expect(screenOf(terminal)).toContainText('seti-drawer')
  await expect.poll(async () => (await shells())[0]).toMatchObject({ pid, attached: true })

  await terminal.getByRole('button', { name: 'Close terminal', exact: true }).click()
  await expect(terminalTabs(page)).toHaveCount(0)
  await expect.poll(shells).toEqual([])
  await page.keyboard.press('Control+Backquote')
  await expect(terminal).toHaveCount(0)
  await expect(agentHeader(page).getByRole('button', { name: 'Terminal', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
})

test("the Terminal tab's bar renames, finds and switches terminals, and a stopped shell restarts", async ({ page }) => {
  await openHomeTerminal(page)
  const terminal = terminalIn(page)
  await expect(terminalTabs(page)).toHaveText(['Home'])
  await run(terminal, 'pwd; echo one-$((0+1))')
  await expect(screenOf(terminal)).toContainText('one-1')

  await newShell(page, terminal, 'Home')
  await expect(terminalTabs(page)).toHaveText(['Home', 'Home 2'])
  await run(terminal, 'echo two-$((1+1)); echo pid-$$')
  await expect(screenOf(terminal)).toContainText('two-2')
  await expect(screenOf(terminal)).not.toContainText('one-1')
  await terminal.getByRole('button', { name: 'More terminal actions' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const name = terminal.getByRole('textbox', { name: 'Terminal name' })
  await name.fill('build')
  await name.press('Enter')
  await expect(name).toHaveCount(0)
  await expect(terminalTabs(page)).toHaveText(['Home', 'build'])

  await terminal.getByRole('button', { name: 'Find in terminal output' }).click()
  const find = terminal.getByRole('searchbox', { name: 'Find in terminal' })
  await expect(find).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(find).toHaveCount(0)

  await terminalTabs(page).first().click()
  await expect(screenOf(terminal)).toContainText('one-1')
  await terminalTabs(page).nth(1).click()
  await expect(screenOf(terminal)).toContainText('two-2')
  const pid = await shellPid(screenOf(terminal))

  const id = await page.evaluate(() => {
    const list = JSON.parse(localStorage.getItem('seti.terminals') ?? '{}') as { terminals?: TerminalRef[] }
    return list.terminals?.find((entry) => entry.name === 'build')?.id ?? ''
  })
  expect((await page.request.post(`/api/terminals/${id}/stop`, { data: {} })).ok(), 'stop the shell').toBe(true)
  await expect(terminal.getByRole('status')).toHaveText('Stopped from Seti')
  await terminal.getByRole('button', { name: 'Restart', exact: true }).click()
  await run(terminal, 'echo after-$((2+2)); echo pid-$$')
  await expect(screenOf(terminal)).toContainText('after-4')
  const restarted = await shellPid(screenOf(terminal))
  expect(restarted).not.toBe(pid)

  await terminal.getByRole('button', { name: 'Restart terminal' }).click()
  await run(terminal, 'echo again-$((3+3)); echo pid-$$')
  await expect(screenOf(terminal)).toContainText('again-6')
  expect(await shellPid(screenOf(terminal))).not.toBe(restarted)
})

test('a home terminal moves into the grid from an empty panel and back, keeping its shell', async ({
  page,
  request,
}) => {
  const [main] = await apiData<WorkspaceEntry[]>(request, '/workspaces')
  const empty = { layout: { panels: [], locked: false } }
  expect((await request.put(`/api/mods/grid/layouts/${main?.id ?? ''}`, { data: empty })).ok()).toBe(true)
  await openHomeTerminal(page)
  const terminal = terminalIn(page)
  await run(terminal, 'echo moving-$((6*7)); echo pid-$$')
  await expect(screenOf(terminal)).toContainText('moving-42')
  const pid = await shellPid(screenOf(terminal))
  const agent = page.url()

  await page.goto('/#agents')
  await toggleGrid(page)
  await expectGridOn(page, true)
  await page.getByRole('option', { name: /^Home terminal$/u }).click()
  const tile = tileIn(page, 'Home')
  await run(tile, 'echo tile-pid-$$')
  await expect(screenOf(tile)).toContainText(`tile-pid-${pid}`)

  await tile.getByRole('button', { name: 'More terminal actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Open alone' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Remove from grid' }).click()
  await expect(tile).toHaveCount(0)
  await toggleGrid(page)
  await expectGridOn(page, false)
  await page.goto(agent)
  await openTerminalTab(page)
  await terminalTabs(page).filter({ hasText: 'Home' }).click()
  await run(terminal, 'echo back-pid-$$')
  await expect(screenOf(terminal)).toContainText(`back-pid-${pid}`)
})

test("the dock a viewer left becomes terminals an agent's Terminal tab lists", async ({ page }) => {
  const host = await seedIdleAgent(unique('Dock host'))
  await page.goto(`/#agents/${host}`)
  const id = randomUUID()
  const dock = {
    open: true,
    size: 'normal',
    height: 320,
    tabs: [
      { id: randomUUID(), name: 'Home', taskId: null, cwd: null, sandboxed: false },
      { id, name: 'Old shell', taskId: null, cwd: null, sandboxed: false },
    ],
    active: id,
  }
  await page.evaluate((stored) => {
    localStorage.setItem('seti.terminal.dock', stored)
  }, JSON.stringify(dock))
  await page.reload()
  await openTerminalTab(page)
  await expect(terminalTabs(page)).toHaveText(['Home', 'Old shell'])
  await terminalTabs(page).nth(1).click()
  const terminal = terminalIn(page)
  await run(terminal, 'echo kept-$((1+1))')
  await expect(screenOf(terminal)).toContainText('kept-2')
  const stored = await page.evaluate(() => [
    localStorage.getItem('seti.terminal.dock'),
    localStorage.getItem('seti.terminals'),
  ])
  expect(stored[0]).toBeNull()
  expect(JSON.parse(stored[1] ?? '{}')).toMatchObject({ terminals: [{ name: 'Home' }, { id, name: 'Old shell' }] })
})

test('the shell gets every row the view has, and Ctrl+C, Ctrl+V and copy work as in a desktop terminal', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openHomeTerminal(page)
  const terminal = terminalIn(page)
  await run(terminal, 'echo ready-$((1+1))')
  await expect(screenOf(terminal)).toContainText('ready-2')
  const rows = await shellRows(terminal)
  const { drawn, fit } = await screenRows(terminal)
  expect(rows).toBe(drawn)
  expect(drawn).toBe(fit)
  await page.setViewportSize({ width: 1200, height: 600 })
  await expect.poll(async () => shellRows(terminal)).toBeLessThan(rows)
  expect(await shellRows(terminal)).toBe((await screenRows(terminal)).drawn)

  await run(terminal, 'echo copy-$((6*7))-done')
  const line = screenOf(terminal)
    .locator('> div')
    .filter({ hasText: /^copy-42-done/u })
  const word = await line.locator('span').first().boundingBox()
  await page.mouse.dblclick((word?.x ?? 0) + 5, (word?.y ?? 0) + 5)
  await page.keyboard.press('Control+C')
  await expect.poll(async () => page.evaluate(async () => navigator.clipboard.readText())).toBe('copy-42-done')

  await page.evaluate(async () => navigator.clipboard.writeText('echo pasted-$((5*5))'))
  await terminal.locator('.xterm-helper-textarea').focus()
  await page.keyboard.press('Control+V')
  await page.keyboard.press('Enter')
  await expect(screenOf(terminal)).toContainText('pasted-25')
  await expect(screenOf(terminal)).not.toContainText('^V')
  await terminal.locator('.xterm-helper-textarea').evaluate((textarea) => {
    const data = new DataTransfer()
    data.setData('text/plain', 'echo menu-$((4*4))')
    textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await page.keyboard.press('Enter')
  await expect(screenOf(terminal)).toContainText('menu-16')

  await run(terminal, 'sleep 100')
  await page.keyboard.press('Control+C')
  await run(terminal, 'echo woke-$((2+5))')
  await expect(screenOf(terminal)).toContainText('woke-7', { timeout: 5000 })
})

test('Shift+Enter sends a new line, and a program copies to the clipboard through OSC 52 but never reads it', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const sent = typedInput(page)
  await openHomeTerminal(page)
  const terminal = terminalIn(page)
  await run(terminal, 'echo ready-$((1+1))')
  await expect(screenOf(terminal)).toContainText('ready-2')
  const start = sent.length
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('Control+Enter')
  await expect.poll(() => sent.slice(start)).toEqual(['\x1b\r', '\r'])

  await page.evaluate(async () => navigator.clipboard.writeText('kept'))
  await run(terminal, String.raw`printf '\033]52;c;?\a'; echo asked-$((2+3))`)
  await expect(screenOf(terminal)).toContainText('asked-5')
  await run(terminal, String.raw`printf '\033]52;c;%s\a' "$(printf osc-%s 52 | base64)"; echo wrote-$((3+4))`)
  await expect(screenOf(terminal)).toContainText('wrote-7')
  await expect.poll(async () => page.evaluate(async () => navigator.clipboard.readText())).toBe('osc-52')
  expect(
    sent.filter((data) => data.includes(']52;')),
    'a read request gets no answer',
  ).toEqual([])
})

test("agents' More menus carry no terminal row, and a grid tile's header has no Terminal button", async ({ page }) => {
  const title = unique('No terminal')
  const id = await seedIdleAgent(title)
  await page.goto(`/#agents/${id}`)
  await expect(agentHeader(page).getByRole('heading', { name: title })).toBeVisible()
  expect(await moreRows(page)).not.toContainEqual(expect.stringMatching(/Terminal/))
  await openInGrid(page)
  const cell = page.locator('[data-grid-panel]').filter({ has: page.getByRole('heading', { name: title }) })
  await expect(cell.getByRole('button', { name: 'Terminal', exact: true })).toHaveCount(0)
  await cell.getByRole('button', { name: 'More actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Processes' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /Terminal/ })).toHaveCount(0)
  await expect(agentPanel(page)).toHaveCount(0)
})
