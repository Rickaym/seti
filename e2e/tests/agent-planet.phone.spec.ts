import type { Page } from '@playwright/test'
import { colouredChat, colourIn, COLOURS } from './support/agent-colour.js'
import { filterList, mockCalmPrs, rowOf } from './support/calm-agents.js'
import { messageBox } from './support/calm-chat.js'
import { agentHeader } from './support/calm-header.js'
import { tokenColour } from './support/calm-layout.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { customProperty, onlyPlanet, planetShape, room, seedPlanets } from './support/planets.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')
const bubble = (page: Page) => main(page).locator('[data-own-message] [data-find-text]').first()

test('on a phone each agent row leads with its planet and keeps a 44 px target', async ({ page }) => {
  const seeded = await seedPlanets()
  await mockCalmPrs(page)
  await page.goto('/#agents')
  await filterList(main(page), seeded.prefix)
  const expected = [
    [seeded.running, 'running', 'planet-orbit'],
    [seeded.blocked, 'blocked', 'stroke-attention'],
    [seeded.failed, 'error', 'stroke-destructive'],
    [seeded.paused, 'waiting', 'none'],
  ] as const
  for (const [id, state, ring] of expected) {
    const row = rowOf(main(page), id)
    const planet = await onlyPlanet(row)
    const shape = await planetShape(planet)
    expect([shape.state, shape.ring]).toEqual([state, ring])
    expect((await planet.boundingBox())?.width).toBe(16)
    await expectTouchTarget(row, `${state} row`)
  }
  await expect(rowOf(main(page), seeded.running).locator('[data-planet]')).toHaveAttribute(
    'data-agent-color',
    COLOURS.teal,
  )
  await expectFitsPhone(page, 'agent list with planets')
})

test("on a phone the chat takes the agent's colour as its room, under a planet by the name", async ({ page }) => {
  const id = await colouredChat('Phone room', COLOURS.pink)
  await page.goto(`/#agents/${id}`)
  await expect(bubble(page)).toBeVisible()
  const planet = agentHeader(page).locator('[data-planet]')
  await expect(planet).toHaveAttribute('data-agent-color', COLOURS.pink)
  expect((await planet.boundingBox())?.width).toBe(20)
  const name = await agentHeader(page).locator('h2').boundingBox()
  const box = await planet.boundingBox()
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(name?.x ?? 0)

  expect(await colourIn(room(page), '--agent-room')).not.toBe(await tokenColour(page, '--background'))
  expect(await customProperty(room(page), '--room-depth')).toBe('9rem')
  const header = await agentHeader(page).boundingBox()
  const transcript = await room(page).boundingBox()
  expect(transcript?.y ?? 0).toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 0))
  await expect(bubble(page)).toHaveCSS('background-color', await colourIn(messageBox(page), '--agent-faint'))
  await expectFitsPhone(page, 'coloured agent chat')
})
