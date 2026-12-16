import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'
import { openHomeTerminal, run, screenOf, terminalIn } from './terminal.js'

/** Nerd Font icons as nvim draws them: a powerline arrow, Seti, Font Awesome and Material Design. */
export const ICONS = ['\u{E0B0}', '\u{E5FF}', '\u{F07B}', '\u{F0214}']
/** The same icons as the octal bytes printf writes, so the shell's locale cannot change them. */
export const ICON_BYTES = String.raw`\356\202\260 \356\227\277 \357\201\273 \363\260\210\224`

const FONT_FILE = /\/assets\/nerd-symbols-[\w-]+\.woff2$/

/** The icon font files the page asked for. */
function fontRequests(page: Page): string[] {
  const asked: string[] = []
  page.on('request', (request) => {
    if (FONT_FILE.test(new URL(request.url()).pathname)) {
      asked.push(request.url())
    }
  })
  return asked
}

/** Whether each icon draws from the icon font in the font family the terminal's rows use. */
export const drawnFromIcons = async (terminal: Locator) =>
  screenOf(terminal).evaluate((rows, icons) => {
    const family = getComputedStyle(rows).fontFamily
    const canvas = document.createElement('canvas').getContext('2d')
    const width = (font: string, text: string) => {
      if (canvas === null) {
        return -1
      }
      canvas.font = font
      return canvas.measureText(text).width
    }
    return icons.map(
      (icon) =>
        family.includes('Seti Symbols') &&
        document.fonts.check(`16px "Seti Symbols"`, icon) &&
        width(`16px ${family}`, icon) === width(`16px "Seti Symbols"`, icon),
    )
  }, ICONS)

/** The left edge of the first `text` the terminal draws. */
const leftOf = async (terminal: Locator, text: string) =>
  screenOf(terminal).evaluate((rows, wanted) => {
    const walker = document.createTreeWalker(rows, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1
      if (at !== -1) {
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + 1)
        return range.getBoundingClientRect().left
      }
    }
    return null
  }, text)

/**
 * A shell that prints only text leaves the icon font on the server; once it prints Nerd Font
 * icons, the font loads, draws them and keeps the next text on its column.
 */
export async function terminalDrawsIcons(page: Page): Promise<void> {
  const asked = fontRequests(page)
  await page.goto('/#settings')
  await openHomeTerminal(page, { fresh: true })
  const terminal = terminalIn(page)
  await run(terminal, 'echo plain-$((1+1))')
  await expect(screenOf(terminal)).toContainText('plain-2')
  expect(asked, 'no icon font for plain text').toEqual([])

  await run(terminal, `printf 'icons ${ICON_BYTES} done-%s\\n0123456789abcd%s\\n' $((2+1)) $((1000+7))`)
  await expect(screenOf(terminal)).toContainText('done-3')
  await expect(screenOf(terminal)).toContainText(`icons ${ICONS.join(' ')} done-3`)
  await expect.poll(async () => drawnFromIcons(terminal)).toEqual(ICONS.map(() => true))
  expect(new Set(asked.map((url) => new URL(url).pathname.split('-')[2])).size, 'both icon faces').toBe(2)

  await expect
    .poll(async () => {
      const icon = await leftOf(terminal, 'done-3')
      const plain = await leftOf(terminal, '1007')
      return icon === null || plain === null ? null : Math.abs(icon - plain)
    }, 'text after the icons keeps its column')
    .toBeLessThan(1)
}
