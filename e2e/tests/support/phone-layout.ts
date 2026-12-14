import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.js'
import { settled, TARGET_PX } from './reach-check.js'

/** Phones get label sizes a step up; nothing with text may render smaller than this. */
const MIN_FONT_PX = 11

interface Probe {
  minFont: number
  /** Elements, and everything inside them, that may sit past the viewport on purpose. */
  ignore: string
}

/** Runs in the page: each element past the viewport after clipping, and each too-small text. */
function layoutProblems({ minFont, ignore }: Probe): string[] {
  const width = document.documentElement.clientWidth
  const name = (el: Element) => {
    const label = el.getAttribute('aria-label') ?? el.getAttribute('data-slot')
    const tag = label === null ? el.tagName.toLowerCase() : `${el.tagName.toLowerCase()} ${label}`
    return `<${tag}> "${el.textContent.trim().slice(0, 40)}"`
  }
  /** The horizontal span an element can paint in, narrowed by each ancestor that clips it. */
  const visibleSpan = (el: Element): [number, number] => {
    const box = el.getBoundingClientRect()
    let [left, right] = [box.left, box.right]
    for (let node = el.parentElement; node !== null && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.position === 'fixed') {
        break
      }
      if (style.overflowX !== 'visible') {
        const clip = node.getBoundingClientRect()
        left = Math.max(left, clip.left)
        right = Math.min(right, clip.right)
      }
    }
    return [left, right]
  }
  const shown = (el: Element) => {
    const box = el.getBoundingClientRect()
    return (
      box.width >= 2 &&
      box.height >= 2 &&
      el.closest(ignore) === null &&
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
  }
  const hasText = (el: Element) =>
    Array.from(el.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim() !== '')

  const problems: string[] = []
  if (document.documentElement.scrollWidth > width) {
    problems.push(`page scrolls sideways: ${String(document.documentElement.scrollWidth)} > ${String(width)}`)
  }
  const outside = new Set<Element>()
  for (const el of Array.from(document.body.querySelectorAll('*')).filter(shown)) {
    const [left, right] = visibleSpan(el)
    if (right > left && (left < -1 || right > width + 1)) {
      outside.add(el)
      if (el.parentElement === null || !outside.has(el.parentElement)) {
        problems.push(`past the viewport (${String(Math.round(left))}..${String(Math.round(right))}): ${name(el)}`)
      }
    }
    const size = parseFloat(getComputedStyle(el).fontSize)
    if (size < minFont && hasText(el)) {
      problems.push(`text at ${String(size)}px: ${name(el)}`)
    }
  }
  return problems
}

/** The control reaches the touch target at rest; a transformed box can lose a float step. */
export async function expectTouchTarget(
  locator: Locator,
  name = 'touch target',
  side: 'height' | 'width' | 'both' = 'height',
): Promise<void> {
  await settled(locator.page())
  const { width = 0, height = 0 } = (await locator.boundingBox()) ?? {}
  const reach = { height, width, both: Math.min(width, height) }[side]
  expect(Math.round(reach * 100) / 100, name).toBeGreaterThanOrEqual(TARGET_PX)
}

interface Edges {
  top: number
  bottom: number
  height: number
}

/** Where `locator` sits once its open animation ends, rounded to whole pixels. */
export async function edgesAtRest(page: Page, locator: Locator): Promise<Edges> {
  await settled(page)
  const box = await locator.boundingBox()
  expect(box, 'bounding box').not.toBeNull()
  const { y = 0, height = 0 } = box ?? {}
  return { top: Math.round(y), bottom: Math.round(y + height), height: Math.round(height) }
}

/** Nothing scrolls the page sideways or pokes past its edges, and all text is readable. */
export async function expectFitsPhone(page: Page, where: string, ignore: readonly string[] = []): Promise<void> {
  await settled(page)
  const probe: Probe = { minFont: MIN_FONT_PX, ignore: ['[aria-hidden="true"]', ...ignore].join(',') }
  expect(await page.evaluate(layoutProblems, probe), where).toEqual([])
}

/** A switch draws small but takes taps on a wider box around it; that box reaches the target. */
export async function expectSwitchTarget(locator: Locator, name = 'switch'): Promise<void> {
  await settled(locator.page())
  const reach = await locator.evaluate((el) => {
    const hit = getComputedStyle(el, '::after')
    const inset = (value: string) => {
      const px = Number.parseFloat(value)
      return Number.isNaN(px) ? 0 : Math.min(0, px)
    }
    return el.getBoundingClientRect().height - inset(hit.top) - inset(hit.bottom)
  })
  expect(reach, name).toBeGreaterThanOrEqual(TARGET_PX)
}

/** Whether the scroller sits on its newest row and neither grew nor moved for two frames. */
async function stillAtLatest(scroller: Locator): Promise<boolean> {
  return scroller.evaluate(async (el) => {
    const read = () => [el.scrollTop, el.scrollHeight, el.clientHeight].join()
    const before = read()
    await new Promise((done) => {
      requestAnimationFrame(() => requestAnimationFrame(done))
    })
    return read() === before && el.scrollHeight - el.scrollTop - el.clientHeight <= 1
  })
}

/**
 * Waits until a transcript has laid out what comes after its rows (fonts, the nav of the user's
 * own messages and the room it keeps) and rests on its newest row.
 */
export async function expectTranscriptAtRest(scroller: Locator): Promise<void> {
  const page = scroller.page()
  await expect(page.getByRole('group', { name: 'Your messages' })).toBeVisible()
  await settled(page)
  await expect.poll(async () => stillAtLatest(scroller)).toBe(true)
}
