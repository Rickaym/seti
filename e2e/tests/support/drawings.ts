import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { MessagePage, PromptPayload } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { apiData, expect } from './fixtures.js'
import { setModEnabled } from './mods.js'
import { filesPanel } from './viewer-files.js'

/** A diagram as an agent writes one: skeletons the canvas completes when it opens. */
export const AGENT_DRAWING = `${JSON.stringify(
  {
    type: 'excalidraw',
    version: 2,
    elements: [
      { type: 'rectangle', id: 'api', x: 0, y: 0, width: 160, height: 60, label: { text: 'API' } },
      { type: 'rectangle', id: 'db', x: 280, y: 0, width: 160, height: 60, label: { text: 'Database' } },
      { type: 'arrow', x: 160, y: 30, width: 120, height: 0, start: { id: 'api' }, end: { id: 'db' } },
    ],
    appState: {},
    files: {},
  },
  null,
  2,
)}\n`

/** Chrome no longer runs unload listeners, and says so when Excalidraw adds one. */
export const EXCALIDRAW_UNLOAD = /Permissions policy violation: unload is not allowed/

/** An idle agent whose working folder holds docs/arch.excalidraw, drawn by the agent. */
export async function seedDrawingAgent(): Promise<{ id: string; dir: string }> {
  const id = randomUUID()
  const dir = path.join(paths.root, `drawings-${id.slice(0, 8)}`)
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'docs', 'arch.excalidraw'), AGENT_DRAWING)
  const db = openSeedDb()
  await db.idleTask(id, 'Architecture', dir, new Date(Date.now() - 60_000).toISOString())
  await db.close()
  return { id, dir }
}

/** Runs the test with the Draw mod on, and turns it off again after. */
async function withDrawMod(request: APIRequestContext, run: () => Promise<void>): Promise<void> {
  await setModEnabled(request, 'draw', true)
  try {
    await run()
  } finally {
    await setModEnabled(request, 'draw', false)
  }
}

/** The open drawing's canvas area. */
export const drawing = (page: Page): Locator => page.locator('[data-drawing]')

/** How many elements the canvas shows, as it tells screen readers. */
export const elementCount = (page: Page): Locator => drawing(page).locator('[data-element-count]')

/** The element types and texts a drawing file holds. */
export function drawn(file: string): { types: string[]; texts: string[] } {
  const elements = (JSON.parse(fs.readFileSync(file, 'utf8')) as { elements: Record<string, unknown>[] }).elements
  return {
    types: elements.map((element) => String(element.type)),
    texts: elements.flatMap((element) => (typeof element.text === 'string' ? [element.text] : [])),
  }
}

/** Draws a rectangle by dragging across the canvas, then a text, as a person does. */
export async function drawBoxAndText(page: Page, text: string): Promise<void> {
  const area = drawing(page).locator('canvas.interactive')
  const box = await area.boundingBox()
  if (box === null) {
    throw new Error('the canvas is not on screen')
  }
  const at = (dx: number, dy: number) => ({ x: box.x + box.width * dx, y: box.y + box.height * dy })
  await drawing(page)
    .getByTitle(/^Rectangle/)
    .click()
  const from = at(0.3, 0.35)
  const to = at(0.55, 0.55)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await drawing(page).getByTitle(/^Text/).click()
  const spot = at(0.35, 0.75)
  await page.mouse.click(spot.x, spot.y)
  await page.keyboard.type(text)
  await page.keyboard.press('Escape')
}

/** The prompts the agent was sent, oldest first. */
export async function prompts(page: Page, taskId: string): Promise<PromptPayload[]> {
  const result = await apiData<MessagePage>(page.request, `/tasks/${taskId}/messages?limit=50`)
  return result.messages.flatMap((row) => (row.kind === 'prompt' ? [row.payload] : []))
}

/** Opens Files on the agent's page. */
export async function openFiles(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const panel = filesPanel(page)
  await expect(panel).toBeVisible()
  return panel
}

interface Card {
  id: string
  name: string
}

/** The user's drawings through the mod's own routes, as their devices reach them. */
export const ownDrawings = {
  list: async (request: APIRequestContext): Promise<Card[]> => apiData<Card[]>(request, '/mods/draw/drawings'),
  text: async (request: APIRequestContext, id: string): Promise<string> =>
    (await apiData<{ text: string }>(request, `/mods/draw/drawings/${id}`)).text,
  create: async (request: APIRequestContext, name: string, text?: string): Promise<Card> => {
    const response = await request.post('/api/mods/draw/drawings', { data: { name, text } })
    expect(response.ok(), await response.text()).toBe(true)
    return ((await response.json()) as { data: Card }).data
  },
  clear: async (request: APIRequestContext): Promise<void> => {
    for (const card of await ownDrawings.list(request)) {
      await request.delete(`/api/mods/draw/drawings/${card.id}`)
    }
  },
}

/** Runs the test with the Draw mod on and no drawings of the user's, and cleans up after. */
export async function withOwnDrawings(request: APIRequestContext, run: () => Promise<void>): Promise<void> {
  await withDrawMod(request, async () => {
    await ownDrawings.clear(request)
    try {
      await run()
    } finally {
      await ownDrawings.clear(request)
    }
  })
}

/** The drawings window, or the whole-screen view on a phone. */
export const drawingsSurface = (page: Page): Locator => page.getByRole('region', { name: 'Drawings', exact: true })

/** Waits until the Draw mod's UI half runs, which binds Ctrl+Shift+D. */
export async function drawReady(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Drawings', exact: true }).first()).toBeAttached()
}
