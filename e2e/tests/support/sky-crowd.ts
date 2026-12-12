import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { SystemInfo } from '@seti/shared'
import { seedCalmAgents } from './calm-agents.js'
import { diskHealth } from './disk.js'
import { expect } from './fixtures.js'
import { setModEnabled } from './mods.js'
import { FAILING_PUSH } from './push-health.js'
import { mockResources } from './resources.js'

/** The mods whose status items the crowded bar shows besides Seti's own. */
const CROWD_MODS = ['sample', 'vim'] as const

/**
 * Fills the status row: agents that need the user, missed requests (which stay in Requests), two
 * mod items, and every health item that can warn at once (disk, push, sandbox and resources).
 */
export async function crowdSky(page: Page, request: APIRequestContext): Promise<void> {
  await seedCalmAgents()
  for (const mod of CROWD_MODS) {
    await setModEnabled(request, mod, true)
  }
  await page.route('**/api/system', async (route) => {
    const real = (await (await route.fetch()).json()) as { data: SystemInfo }
    const data: SystemInfo = {
      ...real.data,
      disk: diskHealth('warning'),
      push: FAILING_PUSH,
      sandbox: { ...real.data.sandbox, enabled: false },
    }
    await route.fulfill({ json: { ...real, data } })
  })
  await page.route('**/api/requests/acks', async (route) => route.fulfill({ json: { data: { acks: [], more: 12 } } }))
  await mockResources(page)
}

/** Turns the crowd's mods back off, so the next test starts with Seti's own items only. */
export async function quietSky(request: APIRequestContext): Promise<void> {
  for (const mod of CROWD_MODS) {
    await setModEnabled(request, mod, false)
  }
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

const intersects = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5

/** The boxes of the visible elements a locator matches, with a name for each failure message. */
export async function visibleBoxes(locator: Locator): Promise<{ name: string; box: Box }[]> {
  return locator.evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const rect = node.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0 || getComputedStyle(node).visibility === 'hidden') {
        return []
      }
      const label = node.getAttribute('aria-label') ?? node.getAttribute('data-fold-key') ?? node.tagName
      return [{ name: label, box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }]
    }),
  )
}

/** Fails when any two of the boxes overlap, naming the pair. */
export function expectApart(boxes: readonly { name: string; box: Box }[]): void {
  for (const [index, a] of boxes.entries()) {
    for (const b of boxes.slice(index + 1)) {
      expect(intersects(a.box, b.box), `${a.name} overlaps ${b.name}`).toBe(false)
    }
  }
}

/** Fails when any box reaches into the region, naming it. */
export function expectClearOf(boxes: readonly { name: string; box: Box }[], region: Box): void {
  for (const { name, box } of boxes) {
    expect(intersects(box, region), `${name} reaches under the window controls`).toBe(false)
  }
}
