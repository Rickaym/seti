import type { APIRequestContext, Locator, Page, TestInfo } from '@playwright/test'
import { BUNDLED_THEMES, chooseTheme } from './calm-themes.js'
import { expect } from './fixtures.js'

/** The open agent's header. */
export const agentHeader = (page: Page) => page.getByRole('main').getByTestId('agent-header')

/** A header's PR mark, which opens the list of linked PRs. */
export const prChip = (header: Locator) => header.locator('[data-pr-chip]')

/** Opens the list of linked PRs from the PR mark of the open agent's header or the given one. */
export async function openLinkedPrs(page: Page, header: Locator = agentHeader(page)): Promise<Locator> {
  await prChip(header).click()
  const list = page.getByRole('dialog', { name: /^Linked PRs/ })
  await expect(list).toBeVisible()
  return list
}

/** Opens the header's More menu and picks a row by its name. */
export async function pickMore(page: Page, name: string | RegExp): Promise<void> {
  await expect(page.getByRole('menu')).toHaveCount(0)
  await agentHeader(page).getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menu').getByRole('menuitem', { name }).click()
}

/** The names of the More menu's rows, then closes it. */
export async function moreRows(page: Page): Promise<string[]> {
  await expect(page.getByRole('menu')).toHaveCount(0)
  await agentHeader(page).getByRole('button', { name: 'More actions' }).click()
  const rows = page.getByRole('menu').getByRole('menuitem')
  await expect(rows.first()).toBeVisible()
  const names = await rows.evaluateAll((items) =>
    items.map((item) => (item.querySelector('span')?.textContent ?? '').trim()),
  )
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  return names
}

interface Box {
  name: string
  x: number
  y: number
  width: number
  height: number
}

/** The header's parts: what stands alone, each child of its two halves, and each PR chip part. */
const PARTS = [
  ':scope > :not([data-slot="crumb"], [data-slot="tools"])',
  '[data-slot="crumb"] > *',
  '[data-slot="tools"] > *',
  '[data-slot="crumb"] [role="group"] > *',
  '[data-slot="tools"] [role="group"] > *',
].join(', ')

/**
 * What each visible part of the header draws, named for the failure: its content clipped to its
 * own box, so a touch target's padding or a truncated title's hidden tail does not count.
 */
async function headerBoxes(header: Locator): Promise<Box[]> {
  return header.evaluate((root, selector) => {
    const parts = root.querySelectorAll<HTMLElement>(selector)
    return [...parts].flatMap((el) => {
      const outer = el.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(el)
      const ink = range.getBoundingClientRect()
      const x = Math.max(outer.left, ink.left)
      const y = Math.max(outer.top, ink.top)
      const width = Math.min(outer.right, ink.right) - x
      const height = Math.min(outer.bottom, ink.bottom) - y
      if (width <= 0 || height <= 0 || el.getAttribute('role') === 'group') {
        return []
      }
      const name = el.getAttribute('aria-label') ?? el.textContent.trim().slice(0, 30)
      return [{ name, x, y, width, height }]
    })
  }, PARTS)
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5

/** No two parts of the header overlap, and every part sits inside the header. */
export async function expectNoOverlap(header: Locator, where: string): Promise<void> {
  const outer = await header.boundingBox()
  if (outer === null) {
    throw new Error('the header is not laid out')
  }
  const boxes = await headerBoxes(header)
  expect(boxes.length, `${where}: header parts`).toBeGreaterThan(3)
  for (const [i, a] of boxes.entries()) {
    expect(a.x, `${where}: ${a.name} starts inside the header`).toBeGreaterThanOrEqual(outer.x - 0.5)
    expect(a.x + a.width, `${where}: ${a.name} ends inside the header`).toBeLessThanOrEqual(outer.x + outer.width + 0.5)
    for (const b of boxes.slice(i + 1)) {
      expect(overlaps(a, b), `${where}: ${a.name} overlaps ${b.name}`).toBe(false)
    }
  }
}

/** Shoots the open agent's page in each bundled theme and scheme; `ready` waits for its parts. */
export async function shootHeader(
  page: Page,
  request: APIRequestContext,
  info: TestInfo,
  shot: { id: string; device: string; ready: (page: Page) => Promise<void> },
): Promise<number> {
  let shots = 0
  for (const theme of BUNDLED_THEMES) {
    await chooseTheme(request, theme)
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(`/?look=${theme}-${scheme}#agents/${shot.id}`)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await shot.ready(page)
      await expectNoOverlap(agentHeader(page), `${theme} ${scheme}`)
      await page.screenshot({ path: info.outputPath(`${shot.device}-${theme}-${scheme}.png`) })
      shots += 1
    }
  }
  return shots
}
