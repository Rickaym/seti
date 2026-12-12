import type { Locator, Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { openReadyEa } from './support/calm-ea.js'
import { botSays } from './support/fake-ea.js'
import { expect, test } from './support/fixtures.js'
import { appHeader, eaRow, sidebar } from './support/frame.js'
import { expectHint } from './support/hint.js'

test.use({ permissions: ['microphone'] })

const LINE =
  'Two agents wait on you: the release branch needs a review of its migration, and the docs agent asks ' +
  'whether the new setup page should replace the old one or sit beside it until the next release.'

const tools = (page: Page) => sidebar(page).getByRole('navigation', { name: 'Tools' })
const chip = (page: Page) => eaRow(page).getByTestId('ea-bar')
const heightOf = async (locator: Locator) => Math.round((await locator.boundingBox())?.height ?? 0)

test.beforeEach(async ({ request }) => {
  expect((await request.delete('/api/ea/history')).ok()).toBe(true)
})

async function startCall(page: Page): Promise<void> {
  await eaRow(page).getByRole('button', { name: 'Start an EA call' }).click()
  await expect(chip(page).getByTestId('ea-bar-status')).toHaveText('Listening')
}

/** The sidebar's agent list scroller, scrolled part way down. */
async function scrollAgents(page: Page): Promise<Locator> {
  const list = sidebar(page).locator('[data-slot="sidebar-agents"] [data-calm-agents]')
  await list.evaluate((element) => {
    element.scrollTo({ top: 120 })
  })
  await expect.poll(async () => list.evaluate((element) => element.scrollTop)).toBe(120)
  return list
}

test('the sidebar has one EA row, directly above the icon grid, and it opens the EA', async ({ page }) => {
  await openReadyEa(page)
  await page.goto('/#home')
  await expect(eaRow(page)).toHaveCount(1)
  const sections = sidebar(page).getByRole('navigation', { name: 'Sections' })
  await expect(sections.getByRole('button')).toHaveText(['Home', 'Requests'])
  const row = await eaRow(page).boundingBox()
  const grid = await tools(page).boundingBox()
  expect(Math.abs((row?.y ?? 0) + (row?.height ?? 0) - (grid?.y ?? 0))).toBeLessThanOrEqual(1)

  const open = eaRow(page).getByRole('button', { name: /^EA/ }).first()
  await expect(eaRow(page).getByRole('button', { name: 'Start an EA call' })).toBeVisible()
  await expect(chip(page)).toHaveCount(0)
  await expect(appHeader(page).getByRole('group', { name: 'EA' })).toHaveCount(0)
  await open.click()
  await expect(page).toHaveURL(/#ea$/)
  await expect(open).toHaveAttribute('aria-current', 'page')
})

test('while the EA is live its row is the chip with the state and the latest line, then a row again', async ({
  page,
}) => {
  for (const n of Array.from({ length: 24 }, (_, i) => i + 1)) {
    await seedIdleAgent(`EA row neighbour ${String(n)}`)
  }
  await openReadyEa(page)
  await page.goto('/#home')
  const row = eaRow(page)
  const rest = await heightOf(row)
  const list = await scrollAgents(page)

  await startCall(page)
  await expect(row.getByRole('status')).toHaveText('EA Listening')
  await expect(appHeader(page).locator('[data-slot="sky-call"]')).toHaveCount(0)
  await expect(appHeader(page).getByText('Listening')).toHaveCount(0)
  for (const name of ['EA call controls', 'Mute microphone', 'Hang up the EA call', 'Open EA']) {
    await expect(chip(page).getByRole('button', { name, exact: true })).toBeVisible()
  }

  await botSays(page, 'bot-started-speaking')
  await botSays(page, 'bot-output', {
    text: LINE,
    segment_id: 1,
    will_be_spoken: true,
    spoken_progress: { accumulated_text: LINE, remaining_text: '' },
  })
  const status = chip(page).getByTestId('ea-bar-status')
  await expect(status).toHaveText('EA speaking')
  const caption = chip(page).getByTestId('ea-bar-caption')
  await expect(caption).toHaveText(`EA: ${LINE}`)
  const lines = await caption.evaluate(
    (element) => element.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(element).lineHeight),
  )
  expect(Math.round(lines)).toBe(2)
  await expectHint(page, caption, `EA: ${LINE}`)
  await expect(row.getByRole('status')).toHaveText('EA Listening')
  await expect.poll(async () => heightOf(row)).toBeGreaterThan(rest + 30)
  expect(await list.evaluate((element) => element.scrollTop)).toBe(120)

  await chip(page).getByRole('button', { name: 'Open EA' }).click()
  await expect(page).toHaveURL(/#ea$/)
  await expect(chip(page).getByRole('button', { name: 'Open EA' })).toHaveAttribute('aria-current', 'page')

  await chip(page).getByRole('button', { name: 'Hang up the EA call' }).click()
  await expect(chip(page)).toHaveCount(0)
  await expect(row.getByRole('button', { name: 'Start an EA call' })).toBeVisible()
  await expect(row.getByRole('status')).toHaveText('')
  await expect.poll(async () => heightOf(row)).toBe(rest)
})

test('the row changes height smoothly, and at once with reduced motion', async ({ page }) => {
  await openReadyEa(page)
  await page.goto('/#home')
  const smooth = eaRow(page).locator('[data-slot="smooth-height"]')
  await expect(smooth).toHaveCSS('transition-property', 'height')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(smooth).toHaveCSS('transition-duration', '0s')
  await startCall(page)
  await expect(chip(page)).toBeVisible()
})

test('collapsed to a rail, the EA icon alone shows the live state and opens the EA', async ({ page }) => {
  await openReadyEa(page)
  await page.goto('/#home')
  await startCall(page)
  await page.keyboard.press('Control+b')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  const icon = eaRow(page).getByRole('button', { name: 'EA: Listening', exact: true })
  await expect(icon).toBeVisible()
  await expect(eaRow(page).getByRole('button')).toHaveCount(1)
  await expect(icon.locator('[data-glyph="running"]')).toBeVisible()
  const box = await icon.boundingBox()
  const grid = await tools(page).boundingBox()
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((grid?.y ?? 0) + 1)
  await icon.click()
  await expect(page).toHaveURL(/#ea$/)
  await page.keyboard.press('Control+b')
  await chip(page).getByRole('button', { name: 'Hang up the EA call' }).click()
  await expect(chip(page)).toHaveCount(0)
  await page.keyboard.press('Control+b')
  await expect(eaRow(page).getByRole('button', { name: 'EA', exact: true })).toBeVisible()
  await expect(eaRow(page).locator('[data-glyph="running"]')).toHaveCount(0)
  await page.keyboard.press('Control+b')
})
