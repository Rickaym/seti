import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task, TerminalStatus } from '@seti/shared'
import { seedIdleAgent } from './agent-chrome.js'
import { agentHeader } from './calm-header.js'
import { agentPanel, expectTab, panelTab } from './calm-panel.js'
import { newShell } from './drawer-terminal.js'
import { apiData, expect, unique } from './fixtures.js'
import { tapMoreAction } from './phone-agent.js'

/** Starts an unsandboxed agent on the fake Claude Code and waits for its first turn to end. */
export async function startIdleAgent(request: APIRequestContext, title: string): Promise<string> {
  const response = await request.post('/api/tasks', {
    data: { title, prompt: `Please greet as ${title}`, sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).status).toBe('idle')
  return id
}

/** The open agent's drawer, whose Terminal tab shows the picked terminal. */
export const terminalIn = (page: Page) => agentPanel(page)

/** A terminal tile in the agent grid. */
export const tileIn = (page: Page, name = 'Terminal') =>
  page.getByRole('region', { name: `Terminal tile: ${name}`, exact: true })

/** What a terminal, alone or in a tile, shows, as xterm renders its rows. */
export const screenOf = (scope: Locator) => scope.locator('.xterm-rows')

/** The input line a touch screen types into a terminal through. */
export const terminalInput = (scope: Locator) => scope.getByRole('textbox', { name: 'Shell input', exact: true })

/** Types a command line into a terminal once its shell prompts, and presses Enter. */
export async function run(scope: Locator, command: string): Promise<void> {
  await expect(scope.getByText('Connecting...')).toHaveCount(0)
  await expect(screenOf(scope)).toContainText('$ ')
  const line = terminalInput(scope)
  const input = (await line.count()) > 0 ? line : scope.locator('.xterm-helper-textarea')
  await input.focus()
  await input.pressSequentially(command)
  await input.press('Enter')
}

/** The terminal's xterm while it reports the mouse to the program, as it marks itself then. */
export const mouseTracking = (scope: Locator) => scope.locator('.xterm.enable-mouse-events')

/**
 * Turns on mouse reports in SGR encoding and bracketed paste once, then prints more than the
 * server keeps, so the sequences that set them are gone from what a new view replays.
 */
export async function floodPastScrollback(scope: Locator): Promise<void> {
  await run(scope, "printf '\\e[?1000;1006h\\e[?2004h'; seq 1 70000; echo flood-$((2+3))")
  await expect(screenOf(scope)).toContainText('flood-5', { timeout: 30_000 })
}

/** The last number printed after `marker-`, as `echo pid-$$` prints it. */
async function lastMark(rows: Locator, marker: string): Promise<string> {
  const text = (await rows.textContent()) ?? ''
  const found = [...text.matchAll(new RegExp(`${marker}-(\\d+)`, 'gu'))].map((match) => match[1] ?? '')
  return found.at(-1) ?? ''
}

/** The pid of the shell a terminal shows, as `echo pid-$$` printed it last. */
export const shellPid = async (rows: Locator) => lastMark(rows, 'pid')

let asked = 0

/** Asks the shell for its rows, as full-screen programs see them, and returns them. */
export async function shellRows(scope: Locator): Promise<number> {
  asked += 1
  const marker = `rows${String(asked)}x`
  await run(scope, `echo ${marker}-$(stty size | cut -d" " -f1)`)
  await expect.poll(async () => lastMark(screenOf(scope), marker)).not.toBe('')
  return Number(await lastMark(screenOf(scope), marker))
}

/** The rows xterm draws and how many of them fit the host it fills. */
export async function screenRows(scope: Locator): Promise<{ drawn: number; fit: number }> {
  return scope.locator('.xterm').evaluate((xterm) => {
    const host = xterm.parentElement
    const row = xterm.querySelector('.xterm-rows > div')
    const drawn = xterm.querySelectorAll('.xterm-rows > div').length
    const height = row?.getBoundingClientRect().height ?? 1
    return { drawn, fit: Math.floor((host?.clientHeight ?? 0) / height) }
  })
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? Infinity) < 768

/**
 * Opens the open agent's Terminal tab, unless it shows: the header's Terminal on a desktop,
 * More's on a phone.
 */
export async function openTerminalTab(page: Page): Promise<void> {
  if (isPhone(page)) {
    await expect(agentHeader(page)).toBeVisible()
    const tab = panelTab(page, 'Terminal')
    if ((await tab.count()) === 0 || (await tab.getAttribute('aria-selected')) !== 'true') {
      await tapMoreAction(page, 'Terminal')
    }
  } else {
    const button = agentHeader(page).getByRole('button', { name: 'Terminal', exact: true })
    await expect(button).toBeVisible()
    if ((await button.getAttribute('aria-pressed')) !== 'true') {
      await button.click()
    }
  }
  await expectTab(page, 'Terminal')
}

interface HomeTerminalOptions {
  /** Starts a new shell even when this browser has one. */
  fresh?: boolean
  /** The tab to show, such as a grid tile's; this browser's own home shells are named Home. */
  name?: string
}

/**
 * Shows a home-folder terminal in an agent's Terminal tab, on a new idle agent unless one is
 * open: the tab `name` names, else a new shell when this browser has none named Home or the test
 * needs a shell no earlier test typed into. Call it again after a reload to show it again.
 */
export async function openHomeTerminal(page: Page, { fresh = false, name = 'Home' }: HomeTerminalOptions = {}) {
  if (!/#agents\/[\w-]{36}$/u.test(page.url())) {
    await page.goto(`/#agents/${await seedIdleAgent(unique('Terminal host'))}`)
  }
  await openTerminalTab(page)
  const tab = agentPanel(page).getByRole('tablist', { name: 'Terminals' }).getByRole('tab', { name, exact: true })
  if (name !== 'Home') {
    await tab.first().click()
  } else if (fresh || (await tab.count()) === 0) {
    await newShell(page, agentPanel(page), 'Home')
  } else {
    await tab.first().click()
  }
}

/** Everything the page sends the shell as typed input. */
export function typedInput(page: Page): string[] {
  const sent: string[] = []
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') {
        return
      }
      const message = JSON.parse(payload) as { type?: string; data?: string }
      if (message.type === 'input' && typeof message.data === 'string') {
        sent.push(message.data)
      }
    })
  })
  return sent
}

/** Every terminal the worker's server runs, whatever opened it. */
export const runningTerminals = async (request: APIRequestContext): Promise<string[]> =>
  (await apiData<TerminalStatus[]>(request, '/terminals')).map((terminal) => terminal.id)

/** Ends every shell the server runs, so a Terminal tab that lists them starts from none. */
export async function stopAllTerminals(request: APIRequestContext): Promise<void> {
  for (const id of await runningTerminals(request)) {
    await request.post(`/api/terminals/${id}/stop`, { data: {} })
  }
}

/** Adds a terminal tile to the grid in view from the grid's own Terminal button. */
export async function addTerminalTile(page: Page): Promise<void> {
  await page.getByRole('group', { name: 'Grid layout' }).getByRole('button', { name: 'Terminal', exact: true }).click()
}
