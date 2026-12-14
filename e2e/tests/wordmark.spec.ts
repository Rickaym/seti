import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures.js'
import { appHeader } from './support/frame.js'

const PHRASE = 'Swarms of Extra Tactical Individuals'

const header = (page: Page) => appHeader(page)
const logo = (page: Page) => header(page).getByRole('img', { name: 'SETI', exact: true })
const phrase = (page: Page) => header(page).getByText(PHRASE, { exact: true }).filter({ visible: true })

/** The logo's animations still running, which is none once every letter has locked. */
const decoding = async (page: Page) =>
  logo(page).evaluate(
    (node) => node.getAnimations({ subtree: true }).filter((animation) => animation.playState !== 'finished').length,
  )

/** How far each capital of the phrase stands from its letter in the SETI logo, in pixels. */
const capitalDrift = async (page: Page) =>
  logo(page).evaluate((node) => {
    const letters = node.querySelector('.wordmark-logo')?.firstChild ?? null
    const range = document.createRange()
    return [...node.querySelectorAll('.wordmark-cap')].map((capital, index) => {
      if (letters === null) {
        return Number.POSITIVE_INFINITY
      }
      range.setStart(letters, index)
      range.setEnd(letters, index + 1)
      return Math.abs(capital.getBoundingClientRect().left - range.getBoundingClientRect().left)
    })
  })

async function rect(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box ?? { x: 0, y: 0, width: 0, height: 0 }
}

test('hovering the logo spells out SETI over the band without moving it, and leaving folds it back', async ({
  page,
}) => {
  await page.goto('/')
  await expect(logo(page)).toHaveAccessibleDescription(PHRASE)
  // The logo font narrows SETI by about 2px when it swaps in, which moves the band.
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  const band = header(page).getByRole('img', { name: /^Daylight/ })
  const before = await rect(band)
  await expect(phrase(page)).toHaveCount(0)

  await logo(page).hover()
  await expect(phrase(page)).toBeVisible()
  expect(await rect(band)).toEqual(before)
  expect(await rect(header(page))).toMatchObject({ height: 48 })

  await page.mouse.move(700, 600)
  await expect(phrase(page)).toHaveCount(0)
  await expect(header(page).getByText('SETI', { exact: true })).toBeVisible()
})

test('the capitals leave from the letters of SETI as it opens and fold back onto them', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  const resting = async () => Math.max(...(await capitalDrift(page)))
  await expect.poll(resting, 'each capital waits on its letter of the logo').toBeLessThan(0.5)
  await logo(page).hover()
  await expect(phrase(page)).toBeVisible()
  await expect.poll(async () => decoding(page)).toBe(0)
  expect(await resting(), 'open, the capitals stand in the phrase').toBeGreaterThan(20)
  await page.mouse.move(700, 600)
  await expect(phrase(page)).toHaveCount(0)
  await expect.poll(resting, 'folded, each capital is back on its letter').toBeLessThan(0.5)
})

test('the spelled-out phrase keeps the logo ink and its halo of the page colour, with no accent or glow', async ({
  page,
}) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.goto('/')
    const { ink, halo, paper } = await header(page)
      .getByText('SETI', { exact: true })
      .evaluate((node) => ({
        ink: getComputedStyle(node).color,
        halo: getComputedStyle(node).textShadow,
        paper: getComputedStyle(document.body).backgroundColor,
      }))
    expect(halo).toBe([1, 2, 4, 8].map((blur) => `${paper} 0px 0px ${String(blur)}px`).join(', '))
    await logo(page).hover()
    await expect(phrase(page)).toBeVisible()
    await expect.poll(async () => decoding(page)).toBe(0)
    const inks = await phrase(page)
      .locator('*')
      .evaluateAll((nodes) =>
        nodes.map((node) => `${getComputedStyle(node).color} ${getComputedStyle(node).textShadow}`),
      )
    expect(new Set(inks)).toEqual(new Set([`${ink} ${halo}`]))
    await page.mouse.move(700, 600)
  }
})

test('keyboard focus spells out SETI and Escape folds it back', async ({ page }) => {
  await page.goto('/')
  await expect(logo(page)).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(logo(page)).toBeFocused()
  await expect(phrase(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(phrase(page)).toHaveCount(0)
})

test('with reduced motion the phrase still shows on hover', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await logo(page).hover()
  await expect(phrase(page)).toBeVisible()
  await page.mouse.move(700, 600)
  await expect(phrase(page)).toHaveCount(0)
})

test('the phrase decodes on its own clock, so a busy page cannot hold it back', async ({ page }) => {
  await page.goto('/')
  await expect(logo(page)).toBeVisible()
  const shown = page.evaluate(async () => {
    const root = document.querySelector('[data-slot="app-logo"]') ?? document.body
    const last = [...root.querySelectorAll('.wordmark-letter')].at(-1)
    const opacity = () => Number(last === undefined ? Number.NaN : getComputedStyle(last).opacity)
    const frame = async () =>
      new Promise((resolve) => {
        requestAnimationFrame(resolve)
      })
    await new Promise((resolve) => {
      new MutationObserver((_, observer) => {
        observer.disconnect()
        resolve(null)
      }).observe(root, { attributes: true, attributeFilter: ['data-open'] })
    })
    await Promise.all(root.getAnimations({ subtree: true }).map(async (animation) => animation.ready))
    const before = opacity()
    const start = performance.now()
    while (performance.now() - start < 1200) {
      // The page's main thread stays busy past the moment the last letter locks.
    }
    // The first frame after the block may carry a time from before it; read in the next.
    await frame()
    await frame()
    return { before, after: opacity() }
  })
  await logo(page).hover()
  const { before, after } = await shown
  expect(before, 'the last letter waits for its turn').toBeLessThan(0.5)
  expect(after, 'it locked while the main thread was busy').toBe(1)
})
