import type { Page } from '@playwright/test'
import { colourAgent, colouredChat, colourIn, COLOURS } from './support/agent-colour.js'
import { filterList, mockCalmPrs, rowOf } from './support/calm-agents.js'
import { messageBox } from './support/calm-chat.js'
import { agentHeader } from './support/calm-header.js'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { tileHeader } from './support/frame.js'
import { openInGrid, toggleGrid } from './support/grid.js'
import { animations, customProperty, onlyPlanet, planetShape, room, seedPlanets } from './support/planets.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const bubble = (page: Page) => page.getByRole('main').locator('[data-own-message] [data-find-text]').first()

test('each row carries one planet that is its colour and its state', async ({ page }) => {
  const seeded = await seedPlanets()
  await mockCalmPrs(page)
  await page.goto('/#home')
  await filterList(sidebar(page), seeded.prefix)
  const expected = [
    [seeded.running, { state: 'running', hollow: false, ring: 'planet-orbit' }],
    [seeded.blocked, { state: 'blocked', hollow: false, ring: 'stroke-attention' }],
    [seeded.asking, { state: 'asking', hollow: false, ring: 'stroke-attention' }],
    [seeded.failed, { state: 'error', hollow: true, ring: 'stroke-destructive' }],
    [seeded.cutOff, { state: 'interrupted', hollow: true, ring: 'none' }],
    [seeded.halted, { state: 'stopped', hollow: true, ring: 'none' }],
    [seeded.paused, { state: 'waiting', hollow: true, ring: 'none' }],
  ] as const
  for (const [id, shape] of expected) {
    const row = rowOf(sidebar(page), id)
    const planet = await onlyPlanet(row)
    expect(await planetShape(planet), shape.state).toEqual(shape)
    await expect(row.locator('[data-status-light]')).toHaveAttribute('role', 'img')
  }
  const running = rowOf(sidebar(page), seeded.running).locator('[data-planet]')
  await expect(running).toHaveAttribute('data-agent-color', COLOURS.teal)
  await expect(running).toHaveCSS('color', await colourIn(running, '--agent-stripe'))
  const blocked = rowOf(sidebar(page), seeded.blocked).locator('[data-planet]')
  await expect(blocked.locator('.stroke-attention')).toHaveCSS('stroke', await tokenColour(page, '--attention'))
  const plain = rowOf(sidebar(page), seeded.asking).locator('[data-planet]')
  await expect(plain).not.toHaveAttribute('data-agent-color')
  await expect(plain).toHaveCSS('color', await tokenColour(page, '--muted-foreground'))
})

test('the orbit turns while an agent runs and stands still for less motion', async ({ page }) => {
  const seeded = await seedPlanets()
  await page.goto(`/#agents/${seeded.running}`)
  const header = agentHeader(page).locator('[data-planet="running"]')
  await expect(header).toBeVisible()
  expect((await header.boundingBox())?.width).toBe(20)
  await expect.poll(async () => animations(header)).toBe(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(async () => animations(header)).toBe(0)
  await expect(header.locator('.planet-orbit')).toBeVisible()
  await page.emulateMedia({ reducedMotion: null })
})

test("an agent's chat is its room: the wash under the header, its messages and its selected row", async ({ page }) => {
  const id = await colouredChat('Room teal', COLOURS.teal)
  await page.goto(`/#agents/${id}`)
  await expect(bubble(page)).toBeVisible()
  const background = await tokenColour(page, '--background')
  const roomColour = await colourIn(room(page), '--agent-room')
  expect(roomColour).not.toBe(background)
  await expect(room(page)).toHaveAttribute('data-room', '')
  expect(await customProperty(room(page), '--room-depth')).toBe('9rem')
  expect(await room(page).evaluate((node) => getComputedStyle(node).backgroundImage)).toContain('linear-gradient')
  await expect(room(page)).toHaveCSS('background-attachment', 'scroll')

  const faint = await colourIn(messageBox(page), '--agent-faint')
  expect(faint).not.toBe(await tokenColour(page, '--accent'))
  await expect(bubble(page)).toHaveCSS('background-color', faint)

  const row = sidebar(page).locator(`[data-task-id="${id}"] [data-row-nav]`)
  await expect(row).toHaveAttribute('aria-current', 'true')
  await expect(row).toHaveCSS('background-color', faint)
  const hairline = await colourIn(row, '--agent-hairline')
  expect(await row.evaluate((node) => getComputedStyle(node).boxShadow)).toContain(hairline)

  await openInGrid(page)
  const panel = page.locator('[data-grid-panel]').filter({ has: page.getByRole('heading', { name: 'Room teal' }) })
  await expect(tileHeader(panel).locator('[data-planet]')).toHaveAttribute('data-agent-color', COLOURS.teal)
  const tileRoom = panel.getByRole('region', { name: 'Transcript' })
  expect(await customProperty(tileRoom, '--room-depth')).toBe('4.5rem')
  expect(await colourIn(tileRoom, '--agent-room')).toBe(roomColour)
  await toggleGrid(page)
})

test('an agent without a colour keeps a plain room and a neutral planet', async ({ page }) => {
  const id = await colouredChat('Room plain', null)
  await colourAgent(id, null)
  await page.goto(`/#agents/${id}`)
  await expect(bubble(page)).toBeVisible()
  expect(await colourIn(room(page), '--agent-room')).toBe(await tokenColour(page, '--background'))
  await expect(bubble(page)).toHaveCSS('background-color', await tokenColour(page, '--accent'))
  const planet = agentHeader(page).locator('[data-planet]')
  await expect(planet).not.toHaveAttribute('data-agent-color')
  await expect(planet).toHaveCSS('color', await tokenColour(page, '--muted-foreground'))
})
