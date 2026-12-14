import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { sidebarButton } from './support/frame.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import {
  floodPastScrollback,
  mouseTracking,
  run,
  stopAllTerminals,
  terminalIn,
  openHomeTerminal,
} from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await stopAllTerminals(request)
})

/** Every input frame the page sends a terminal, typed text and raw bytes alike. */
function sentInput(page: Page): { type: string; data: string }[] {
  const sent: { type: string; data: string }[] = []
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      if (typeof payload === 'string') {
        const message = JSON.parse(payload) as { type?: string; data?: string }
        if (typeof message.type === 'string' && typeof message.data === 'string') {
          sent.push({ type: message.type, data: message.data })
        }
      }
    })
  })
  return sent
}

/** Clicks the terminal's screen and waits for a mouse report of `type` that starts with `head`. */
async function clickReports(terminal: Locator, sent: { type: string; data: string }[], type: string, head: string) {
  const before = sent.length
  await terminal.locator('.xterm-screen').click({ position: { x: 40, y: 40 } })
  const reported = () => sent.slice(before).some((frame) => frame.type === type && frame.data.startsWith(head))
  await expect.poll(reported).toBe(true)
  await terminal.locator('.xterm-helper-textarea').press('Control+c')
}

test('a program keeps the mouse after its terminal is shown again and after a reload', async ({ page, request }) => {
  test.slow()
  await stopAllTerminals(request)
  const sent = sentInput(page)
  await page.goto('/#settings')
  await openHomeTerminal(page, { fresh: true })
  const terminal = terminalIn(page)
  await floodPastScrollback(terminal)
  await expect(mouseTracking(terminal)).toHaveCount(1)

  await sidebarButton(page, 'Settings').click()
  await expect(terminal).toHaveCount(0)
  await openHomeTerminal(page)
  await expect(terminal.getByText('Connecting...')).toHaveCount(0)
  await expect(mouseTracking(terminal), 'mouse tracking is on again after a remount').toHaveCount(1)
  await clickReports(terminal, sent, 'input', '\x1b[<0;')

  await page.reload()
  await openHomeTerminal(page)
  await expect(terminal.getByText('Connecting...')).toHaveCount(0)
  await expect(mouseTracking(terminal), 'mouse tracking is on again after a reload').toHaveCount(1)
  await clickReports(terminal, sent, 'input', '\x1b[<0;')

  await run(terminal, "printf '\\e[?1006l'")
  await clickReports(terminal, sent, 'bytes', '\x1b[M')
})
