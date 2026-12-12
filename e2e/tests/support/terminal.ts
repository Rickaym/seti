import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task, TerminalStatus } from '@seti/shared'
import { apiData, expect } from './fixtures.js'
import { calmFrame, menuItem, sidebarButton } from './frame.js'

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

/** A terminal shown alone, as the main view. */
export const terminalIn = (scope: Page | Locator) => scope.getByRole('region', { name: 'Terminal', exact: true })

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

/** Adds a terminal tile to the grid in view: the sidebar's Terminal tool, Terminals in Calm. */
export async function addTerminalTile(page: Page): Promise<void> {
  await sidebarButton(page, calmFrame(page) ? 'Terminals' : 'Terminal').click()
}

/**
 * Opens a terminal alone from the sidebar, or from the phone menu once it is open. Calm goes
 * through its Terminals page: the first shell it lists, or a new one when it lists none or when
 * the test needs a shell no earlier test typed into.
 */
export async function openTerminalAlone(page: Page, { fresh = false }: { fresh?: boolean } = {}): Promise<void> {
  const phone = (page.viewportSize()?.width ?? Infinity) < 768
  if (!calmFrame(page)) {
    await (phone ? menuItem(page, 'Terminal', { exact: true }) : sidebarButton(page, 'Terminal')).click()
    if (fresh) {
      await switchTo(page, terminalIn(page), 'New terminal')
    }
    return
  }
  await (phone ? menuItem(page, 'Terminals', { exact: true }) : sidebarButton(page, 'Terminals')).click()
  const main = page.getByRole('main')
  const listed = main.getByRole('list', { name: 'Terminals' }).getByRole('button', { name: /^Open / })
  const none = main.getByText('No terminals are open.')
  await expect(listed.or(none).first()).toBeVisible()
  const start = main.getByRole('button', { name: 'New terminal' }).first()
  await (fresh || (await none.isVisible()) ? start : listed.first()).click()
}

/** Picks a terminal, or a new one, from the alone view's switcher. */
export async function switchTo(page: Page, terminal: Locator, name: string): Promise<void> {
  await terminal.getByRole('button', { name: 'Switch terminal' }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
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

/** Every terminal the worker's server runs, which a Terminals page lists whatever opened it. */
export const runningTerminals = async (request: APIRequestContext): Promise<string[]> =>
  (await apiData<TerminalStatus[]>(request, '/terminals')).map((terminal) => terminal.id)

/** Ends every shell the server runs, so a page that lists them starts from none. */
export async function stopAllTerminals(request: APIRequestContext): Promise<void> {
  for (const id of await runningTerminals(request)) {
    await request.post(`/api/terminals/${id}/stop`, { data: {} })
  }
}
