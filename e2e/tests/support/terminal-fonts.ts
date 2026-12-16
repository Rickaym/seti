import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'
import { drawnFromIcons, ICON_BYTES, ICONS } from './terminal-icons.js'
import { openHomeTerminal, run, screenOf, terminalIn } from './terminal.js'

const FONT_FILE = /\/assets\/(fira-code|cascadia-code|ibm-plex-mono|source-code-pro)-[\w-]+\.woff2?$/

/** The fonts whose files the page asked for, besides the default. */
function fontRequests(page: Page): Set<string> {
  const asked = new Set<string>()
  page.on('request', (request) => {
    const font = FONT_FILE.exec(new URL(request.url()).pathname)?.[1]
    if (font !== undefined) {
      asked.add(font)
    }
  })
  return asked
}

/** The font family the terminal's rows draw with. */
const rowsFamily = async (terminal: Locator) => screenOf(terminal).evaluate((rows) => getComputedStyle(rows).fontFamily)

async function openFontDialog(page: Page, terminal: Locator): Promise<Locator> {
  await terminal.getByRole('button', { name: 'More terminal actions' }).click()
  await page.getByRole('menuitem', { name: 'Font', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Terminal font' })
  await expect(dialog).toBeVisible()
  return dialog
}

/**
 * Choosing Fira Code applies to the open terminal and outlasts a reload, downloads only that
 * font, keeps icons drawing, and an installed family the device lacks is reported and not used.
 */
export async function terminalTakesAFont(page: Page): Promise<void> {
  const asked = fontRequests(page)
  await page.goto('/#settings')
  await openHomeTerminal(page, { fresh: true })
  const terminal = terminalIn(page)
  await run(terminal, 'echo plain-$((1+1))')
  await expect(screenOf(terminal)).toContainText('plain-2')
  expect([...asked], 'the default font downloads no other').toEqual([])

  const dialog = await openFontDialog(page, terminal)
  await expect(dialog.getByRole('radio', { name: 'JetBrains Mono' })).toHaveAttribute('aria-checked', 'true')
  await dialog.getByRole('radio', { name: 'Fira Code' }).click()
  await expect(dialog.getByRole('radio', { name: 'Fira Code' })).toHaveAttribute('aria-checked', 'true')

  await dialog.getByLabel('Installed font').fill('Seti Nowhere Mono')
  await dialog.getByRole('button', { name: 'Use', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('Not found on this device')
  await expect(dialog.getByRole('radio', { name: 'Fira Code' })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await expect.poll(async () => rowsFamily(terminal)).toContain('Fira Code Variable')
  await expect.poll(async () => page.evaluate(() => document.fonts.check('13px "Fira Code Variable"'))).toBe(true)
  expect([...asked], 'only the chosen font downloads').toEqual(['fira-code'])

  await run(terminal, `printf '${ICON_BYTES} icon-%s\\n' $((5+5))`)
  await expect(screenOf(terminal)).toContainText(`${ICONS.join(' ')} icon-10`)
  await expect.poll(async () => drawnFromIcons(terminal)).toEqual(ICONS.map(() => true))

  await page.reload()
  await openHomeTerminal(page)
  await expect(screenOf(terminal)).toContainText('icon-10')
  await expect.poll(async () => rowsFamily(terminal)).toContain('Fira Code Variable')
  expect([...asked]).toEqual(['fira-code'])
}

/** A chosen font that fails to download gives way to the default, said once. */
export async function failedFontFallsBack(page: Page): Promise<void> {
  await page.route(/\/assets\/cascadia-code-[\w-]+\.woff2$/, async (route) => route.abort())
  await page.goto('/#settings')
  await openHomeTerminal(page, { fresh: true })
  const terminal = terminalIn(page)
  await run(terminal, 'echo plain-$((1+1))')
  const dialog = await openFontDialog(page, terminal)
  await dialog.getByRole('radio', { name: 'Cascadia Code' }).click()
  await expect(page.getByText('Cascadia Code did not load')).toHaveCount(1)
  await expect(dialog.getByRole('radio', { name: 'JetBrains Mono' })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect.poll(async () => rowsFamily(terminal)).toContain('JetBrains Mono Variable')
}
