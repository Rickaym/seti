import type { Locator, Page } from '@playwright/test'
import { colourAgent, COLOURS } from './agent-colour.js'
import { seedCalmAgents, type CalmAgents } from './calm-agents.js'
import { openSeedDb } from './db.js'
import { expect } from './fixtures.js'

/** The seeded agents, one per state, with the states a turn leaves set straight in the database. */
export interface PlanetAgents extends CalmAgents {
  failed: string
  cutOff: string
  halted: string
  paused: string
}

/** One agent per state; the running and blocked agents carry colours. */
export async function seedPlanets(): Promise<PlanetAgents> {
  const seeded = await seedCalmAgents()
  const planets = { failed: seeded.failing, cutOff: seeded.passing, halted: seeded.merged, paused: seeded.plain }
  const db = openSeedDb()
  for (const [status, id] of [
    ['error', planets.failed],
    ['interrupted', planets.cutOff],
    ['stopped', planets.halted],
    ['waiting', planets.paused],
  ] as const) {
    await db.run('UPDATE task SET status = ? WHERE id = ?', status, id)
  }
  await db.close()
  await colourAgent(seeded.running, COLOURS.teal)
  await colourAgent(seeded.blocked, COLOURS.orange)
  return { ...seeded, ...planets }
}

/** What a planet draws: its state, whether its body is hollow and which ring it wears. */
export async function planetShape(planet: Locator): Promise<{ state: string; hollow: boolean; ring: string }> {
  return planet.evaluate((node) => {
    const ring = ['planet-orbit', 'stroke-attention', 'stroke-destructive'].find(
      (name) => node.querySelector(`.${name}`) !== null,
    )
    return {
      state: node.getAttribute('data-planet') ?? '',
      hollow: node.querySelector('.planet-tint') !== null,
      ring: ring ?? 'none',
    }
  })
}

/** How many animations run inside an element. */
export const animations = async (element: Locator): Promise<number> =>
  element.evaluate((node) => node.getAnimations({ subtree: true }).length)

/** A custom property as the element computes it. */
export const customProperty = async (element: Locator, name: string): Promise<string> =>
  element.evaluate((node, property) => getComputedStyle(node).getPropertyValue(property).trim(), name)

/** The transcript's scroller, which carries the room. */
export const room = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Transcript' })

/** Every planet of a row: exactly one, and no glyph or tick beside it. */
export async function onlyPlanet(row: Locator): Promise<Locator> {
  const planet = row.locator('[data-planet]')
  await expect(planet).toHaveCount(1)
  await expect(row.locator('[data-glyph], [data-agent-tick]')).toHaveCount(0)
  return planet
}
