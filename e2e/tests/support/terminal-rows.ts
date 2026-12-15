import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'
import { run, screenOf, screenRows, shellRows, terminalInput } from './terminal.js'

/** Roughly a phone keyboard; a spec shrinks the viewport by this much to stand in for one. */
const KEYBOARD_PX = 300

/**
 * Serves the terminal's font as one of other widths, as a machine whose fallback differs
 * would see it, and holds it until the terminal's socket brings output, as a slow network does.
 */
export async function slowWiderFont(page: Page): Promise<void> {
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
    if (other === undefined) {
      throw new Error('install the wider font before the page loads, so its sans font is seen')
    }
    await route.fulfill({ response: await route.fetch({ url: other }) })
  })
}

/** The terminal's rows as it shows them, without trailing blanks or empty rows at the end. */
export async function shownRows(scope: Locator): Promise<string[]> {
  const rows = (await screenOf(scope).locator(':scope > div').allTextContents()).map((row) => row.trimEnd())
  while (rows.at(-1) === '') {
    rows.pop()
  }
  return rows
}

/** Why the last row or the prompt is hidden: past the host or the inputs, or covered; else ''. */
async function rowsHidden(scope: Locator): Promise<string> {
  const { last, prompt, limit, covered } = await scope.locator('.xterm').evaluate((xterm) => {
    const rows = [...xterm.querySelectorAll('.xterm-rows > div')]
    const below = [...(xterm.closest('[data-terminal-place]')?.children ?? [])].slice(1)
    const tops = below.map((element) => element.getBoundingClientRect().top)
    const end = rows.at(-1)?.getBoundingClientRect()
    const hit = end === undefined ? null : document.elementFromPoint(end.left + 4, end.top + end.height / 2)
    return {
      last: end?.bottom,
      prompt: rows.findLast((row) => /\$\s*$/u.test(row.textContent))?.getBoundingClientRect().bottom,
      limit: Math.min(xterm.parentElement?.getBoundingClientRect().bottom ?? 0, window.innerHeight, ...tops),
      covered: hit === null || !xterm.contains(hit),
    }
  })
  if (last === undefined || prompt === undefined) {
    return 'no rows or no prompt'
  }
  if (Math.max(last, prompt) > limit + 0.5) {
    return `rows end at ${String(last)} and the prompt at ${String(prompt)}, past ${String(limit)}`
  }
  return covered ? 'something covers the last row' : ''
}

/** How xterm's rows, the rows its host fits and the shell's rows differ, measured together. */
async function rowsMismatch(scope: Locator): Promise<string> {
  const shell = await shellRows(scope)
  const { drawn, fit } = await screenRows(scope)
  return drawn === fit && fit > 0 && shell === drawn
    ? ''
    : `drawn ${String(drawn)}, fit ${String(fit)}, shell ${String(shell)}`
}

/**
 * Checks xterm draws every row its host fits, the shell has as many, and the prompt shows; with
 * `resting`, the rows the same room gave before, it checks the room gives as many rows again.
 */
async function expectRowsFit(scope: Locator, where: string, resting?: number): Promise<number> {
  await expect.poll(async () => rowsMismatch(scope), `${where}: xterm, its host and the shell agree on rows`).toBe('')
  expect(await rowsHidden(scope), `${where}: the last row and the prompt show`).toBe('')
  const { drawn } = await screenRows(scope)
  if (resting !== undefined) {
    expect(drawn, `${where}: the same room gives as many rows as before`).toBe(resting)
  }
  return drawn
}

interface RowsFlow {
  /** The page to load first, when opening the terminal does not load one. */
  start?: string
  /** Shows the terminal, the same shell each time, and returns what holds it. */
  open: () => Promise<Locator>
  /** Takes the terminal out of sight, its shell still running. */
  hide: (scope: Locator) => Promise<void>
  /** Stands in for a phone keyboard while typing in the terminal. */
  keyboard: boolean
  /** Serves the terminal font late and of other widths; else rows use the font's own metrics. */
  slowFont: boolean
}

const turned = ({ width, height }: { width: number; height: number }) => ({ width: height, height: width })

/**
 * Checks a terminal fits its rows on first open, after a reload with a clean replay, turned
 * sideways and back, hidden and shown again, and while typing; the same room gives the same rows.
 */
export async function expectRowsThrough(page: Page, flow: RowsFlow): Promise<void> {
  const { start, open, hide, keyboard, slowFont } = flow
  const size = page.viewportSize() ?? { width: 1440, height: 900 }
  if (slowFont) {
    await slowWiderFont(page)
  }
  if (start !== undefined) {
    await page.goto(start)
  }
  let scope = await open()
  await run(scope, 'echo first-$((1+1))')
  await expect(screenOf(scope)).toContainText('first-2')
  const resting = await expectRowsFit(scope, 'first open')
  await expect.poll(async () => (await shownRows(scope)).at(-1)).toMatch(/\$$/u)
  const live = await shownRows(scope)

  await page.reload()
  scope = await open()
  await expect.poll(async () => shownRows(scope), 'the replay reads as the shell wrote it').toEqual(live)
  await expectRowsFit(scope, 'after a reload', resting)

  await page.setViewportSize(turned(size))
  await expectRowsFit(scope, 'turned sideways')
  await page.setViewportSize(size)
  await expectRowsFit(scope, 'turned back', resting)

  await hide(scope)
  scope = await open()
  await expectRowsFit(scope, 'shown again', resting)
  if (!keyboard) {
    return
  }
  const typing = page.locator('html')
  await terminalInput(scope).focus()
  await page.setViewportSize({ width: size.width, height: size.height - KEYBOARD_PX })
  await expect(typing, 'typing mode hands the terminal the room').toHaveAttribute('data-typing', '')
  await expectRowsFit(scope, 'with the keyboard up')
  await terminalInput(scope).blur()
  await page.setViewportSize(size)
  await expect(typing, 'typing mode ends a moment after the keyboard').not.toHaveAttribute('data-typing')
  await expectRowsFit(scope, 'with the keyboard down', resting)
}
