import type { Locator, Page } from '@playwright/test'
import type { EaHealth } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { openReadyEa, rowButton } from './support/calm-ea.js'
import { tokenColour } from './support/calm-layout.js'
import { botSays, fakeEa } from './support/fake-ea.js'
import { expect, test } from './support/fixtures.js'
import { appHeader, eaRow, railToolsButton, sidebar } from './support/frame.js'
import { expectHint, openHint } from './support/hint.js'

test.use({ permissions: ['microphone'] })

const READY: EaHealth = { ok: true, configured: true, missing: [], model: 'gpt-4.1-mini', turn: true }

const LINE =
  'Two agents wait on you: the release branch needs a review of its migration, and the docs agent asks ' +
  'whether the new setup page should replace the old one or sit beside it until the next release.'

/** The height of the chip's line. */
const LINE_PX = 24

const tools = (page: Page) => sidebar(page).getByRole('navigation', { name: 'Tools' })
const chip = (page: Page) => eaRow(page).locator('[data-slot="ea-chip"]')
const live = (page: Page) => eaRow(page).getByTestId('ea-bar')
const line = (page: Page) => chip(page).locator('[data-testid="ea-row-line"], [data-testid="ea-bar-caption"]')
const card = (page: Page) => page.getByRole('region', { name: 'EA call' })
const startButton = (page: Page) => eaRow(page).getByRole('button', { name: 'Start an EA call' })
const hangUpButton = (page: Page) => eaRow(page).getByRole('button', { name: 'Hang up the EA call' })

interface Box {
  x: number
  y: number
  width: number
  height: number
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  if (box === null) {
    throw new Error('the element is not on screen')
  }
  return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }
}

/** The chip's box and its neighbours'; the tools never move, and the chip only grows a line. */
async function frame(page: Page): Promise<Box[]> {
  return Promise.all([boxOf(chip(page)), boxOf(eaRow(page)), boxOf(tools(page))])
}

async function expectState(page: Page, name: string, text: string): Promise<void> {
  await expect(rowButton(page)).toHaveAccessibleName(name)
  if (text === '') {
    await expect(line(page)).toHaveCount(0)
  } else {
    await expect(line(page)).toHaveText(text)
  }
}

/** With a line the chip grows upward by that line: same edges and foot, and the tools stay put. */
function expectGrown(now: Box[], rest: Box[]): void {
  const [chipNow, , toolsNow] = now
  const [chipRest, , toolsRest] = rest
  if (chipNow === undefined || chipRest === undefined) {
    throw new Error('the chip is not laid out')
  }
  expect(toolsNow).toEqual(toolsRest)
  expect({ x: chipNow.x, width: chipNow.width, foot: chipNow.y + chipNow.height }).toEqual({
    x: chipRest.x,
    width: chipRest.width,
    foot: chipRest.y + chipRest.height,
  })
  expect(chipNow.height - chipRest.height).toBe(LINE_PX)
}

test.beforeEach(async ({ request }) => {
  expect((await request.delete('/api/ea/history')).ok()).toBe(true)
})

/** The sidebar's agent list scroller, scrolled part way down. */
async function scrollAgents(page: Page): Promise<Locator> {
  const list = sidebar(page).locator('[data-slot="sidebar-agents"] [data-calm-agents]')
  await list.evaluate((element) => {
    element.scrollTo({ top: 120 })
  })
  await expect.poll(async () => list.evaluate((element) => element.scrollTop)).toBe(120)
  return list
}

test('the sidebar has one EA chip, directly above the icon grid, and it opens the EA', async ({ page }) => {
  await openReadyEa(page)
  await page.goto('/#home')
  await expect(eaRow(page)).toHaveCount(1)
  const sections = sidebar(page).getByRole('navigation', { name: 'Sections' })
  await expect(sections.getByRole('button')).toHaveText(['Home', 'Requests'])
  const row = await boxOf(eaRow(page))
  const grid = await boxOf(tools(page))
  expect(Math.abs(row.y + row.height - grid.y)).toBeLessThanOrEqual(1)

  await expectState(page, 'EA, ready', '')
  await expect(chip(page)).toHaveAttribute('data-tone', 'quiet')
  await expect(startButton(page)).toBeVisible()
  await expect(live(page)).toHaveCount(0)
  await expect(appHeader(page).getByRole('group', { name: 'EA' })).toHaveCount(0)
  await rowButton(page).click()
  await expect(page).toHaveURL(/#ea$/)
  await expect(rowButton(page)).toHaveAttribute('aria-current', 'page')
  await expect(rowButton(page)).toHaveAttribute('aria-keyshortcuts', 'Alt+1')
})

test('the chip is one row at rest and grows one line upward to speak, and its name says the state', async ({
  page,
}) => {
  for (const n of Array.from({ length: 24 }, (_, i) => i + 1)) {
    await seedIdleAgent(`EA row neighbour ${String(n)}`)
  }
  await openReadyEa(page)
  await page.goto('/#home')
  await expectState(page, 'EA, ready', '')
  const rest = await frame(page)
  const start = await boxOf(startButton(page))
  const list = await scrollAgents(page)

  await startButton(page).click()
  await expect(live(page).getByTestId('ea-bar-status')).toHaveText('Listening')
  await expectState(page, 'EA, listening', 'Hang up with Ctrl+Shift+E')
  await expect(chip(page)).toHaveAttribute('data-tone', 'live')
  await expect(eaRow(page).getByRole('status')).toHaveText('EA Listening')
  const talking = await frame(page)
  expectGrown(talking, rest)
  const hangUp = await boxOf(hangUpButton(page))
  expect(hangUp.x + hangUp.width).toBe(start.x + start.width)
  await expect(eaRow(page).getByRole('button', { name: 'Mute microphone' })).toBeVisible()
  await expect(appHeader(page).locator('[data-slot="sky-call"]')).toHaveCount(0)

  await botSays(page, 'bot-started-speaking')
  await botSays(page, 'bot-output', {
    text: LINE,
    segment_id: 1,
    will_be_spoken: true,
    spoken_progress: { accumulated_text: LINE, remaining_text: '' },
  })
  await expect(live(page).getByTestId('ea-bar-status')).toHaveText('EA speaking')
  await expectState(page, 'EA, speaking', `EA: ${LINE}`)
  await expect(eaRow(page).getByRole('status')).toHaveText('EA Listening')
  expect(await frame(page)).toEqual(talking)
  await expectHint(page, chip(page).getByTestId('ea-bar-caption'), `EA: ${LINE}`)
  expect(await list.evaluate((element) => element.scrollTop)).toBe(120)
  await botSays(page, 'bot-stopped-speaking')

  await eaRow(page).getByRole('button', { name: 'Mute microphone' }).click()
  await expect(rowButton(page)).toHaveAccessibleName('EA, mic muted')
  await expect(eaRow(page).getByRole('status')).toHaveText('EA Mic muted')

  await hangUpButton(page).click()
  await expect(live(page)).toHaveCount(0)
  await expectState(page, 'EA, ready', '')
  await expect(eaRow(page).getByRole('status')).toHaveText('')
  expect(await frame(page)).toEqual(rest)
})

test('hovering or focusing the chip opens no card, only a few words', async ({ page }) => {
  await openReadyEa(page)
  await page.goto('/#home')
  await expectHint(page, rowButton(page), 'Open the EA (Alt+1)')
  await expect(card(page)).toHaveCount(0)

  await startButton(page).click()
  await expect(rowButton(page)).toHaveAccessibleName('EA, listening')
  await page.mouse.move(0, 0)
  await chip(page).hover()
  await expect(openHint(page)).toHaveText('Open the EA (Alt+1)')
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.mouse.move(0, 0)
  await hangUpButton(page).focus()
  const button = rowButton(page)
  for (let presses = 0; presses < 4 && !(await button.evaluate((el) => el === document.activeElement)); presses += 1) {
    await page.keyboard.press('Shift+Tab')
  }
  await expect(button).toBeFocused()
  await expect(openHint(page)).toHaveText('Open the EA (Alt+1)')
  await expect(card(page)).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#ea$/)
  await hangUpButton(page).click()
  await expect(live(page)).toHaveCount(0)
})

test('the chip changes colour gently, and at once with reduced motion', async ({ page }) => {
  await openReadyEa(page)
  await page.goto('/#home')
  await expect(chip(page)).toHaveCSS('transition-duration', '0.3s')
  await expect(chip(page)).toHaveCSS('transition-property', /background-color/)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(chip(page)).toHaveCSS('transition-duration', '0s')
  await startButton(page).click()
  await expect(live(page)).toBeVisible()
  await hangUpButton(page).click()
})

test.describe('with the bot gone after the health check', () => {
  test.use({ allowedHttpStatuses: [503] })

  test('a failed call is a fault with its line, and setup an off state of one row that opens the fix', async ({
    page,
  }) => {
    let health: EaHealth = READY
    await page.route('**/api/ea/health', async (route) => route.fulfill({ json: health }))
    await page.route('**/api/ea/ice', async (route) =>
      route.fulfill({ status: 503, json: { error: { title: 'EA is not running', detail: 'bot stopped' } } }),
    )
    await fakeEa(page)
    await page.goto('/#home')
    await expectState(page, 'EA, ready', '')
    const rest = await frame(page)
    const muted = await tokenColour(page, '--muted-foreground')

    await startButton(page).click()
    await expectState(page, 'EA, call failed', 'EA is not running: bot stopped')
    await expect(chip(page)).toHaveAttribute('data-tone', 'fault')
    await expect(chip(page).getByTestId('ea-row-word')).toHaveCSS('color', await tokenColour(page, '--destructive'))
    await expect(startButton(page)).toBeVisible()
    expectGrown(await frame(page), rest)

    health = { ...READY, configured: false, missing: ['OPENAI_API_KEY'] }
    await page.reload()
    await expectState(page, 'EA, not set up', '')
    await expect(chip(page)).toHaveAttribute('data-tone', 'quiet')
    await expect(chip(page).getByTestId('ea-row-word')).toHaveCSS('color', muted)
    await expect(startButton(page)).toHaveCount(0)
    expect(await frame(page)).toEqual(rest)
    await expect(rowButton(page)).toHaveAccessibleDescription('Add its keys in Settings, EA')
    await expectHint(page, rowButton(page), 'Add its keys in Settings, EA')
    await rowButton(page).click()
    await expect(page).toHaveURL(/#settings\/ea$/)
    await expect(page.getByRole('main').getByRole('region', { name: 'EA setup' })).toBeVisible()

    health = { ...READY, configured: false, missing: ['ELEVENLABS_API_KEY'] }
    await page.goto('/#home')
    await page.reload()
    await expectState(page, 'EA, not set up', '')
    await rowButton(page).click()
    await expect(page).toHaveURL(/#ea$/)
  })
})

test('collapsed to a rail, the EA icon alone shows the live state and opens the EA', async ({ page }) => {
  await openReadyEa(page)
  await page.goto('/#home')
  await startButton(page).click()
  await expect(live(page)).toBeVisible()
  await page.keyboard.press('Control+b')
  await expect(sidebar(page)).toHaveAttribute('data-shape', 'rail')
  const icon = eaRow(page).getByRole('button', { name: 'EA, listening', exact: true })
  await expect(icon).toBeVisible()
  await expect(eaRow(page).getByRole('button')).toHaveCount(1)
  await expect(icon.locator('[data-glyph="running"]')).toBeVisible()
  const box = await boxOf(icon)
  const grid = await boxOf(railToolsButton(page))
  expect(box.y + box.height).toBeLessThanOrEqual(grid.y + 1)
  await icon.click()
  await expect(page).toHaveURL(/#ea$/)
  await page.keyboard.press('Control+b')
  await hangUpButton(page).click()
  await expect(live(page)).toHaveCount(0)
  await page.keyboard.press('Control+b')
  await expect(eaRow(page).getByRole('button', { name: 'EA, ready', exact: true })).toBeVisible()
  await expect(eaRow(page).locator('[data-glyph="running"]')).toHaveCount(0)
  await page.keyboard.press('Control+b')
})
