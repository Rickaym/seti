import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { unique } from './fixtures.js'

export interface Shipped {
  id: string
  title: string
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()

/** An idle agent with one turn and one PR that merged an hour ago. */
export async function seedShipped(prefix: string): Promise<Shipped> {
  const db = openSeedDb()
  const id = randomUUID()
  const title = unique(prefix)
  const pr = `https://github.com/acme/web/pull/${String(Date.now() % 100_000)}`
  await db.idleTask(id, title, paths.checkout, hoursAgo(3))
  await db.run(`UPDATE task SET color = '#3baca6' WHERE id = ?`, id)
  const result = {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'Merged.',
    duration_ms: 90_000,
    seti_turn_cost_usd: 0.42,
  }
  await db.message(id, 'sdk', JSON.stringify(result), hoursAgo(2))
  const snapshot = { state: 'merged', conflicting: false, ci: null, review_ids: [], comment_ids: [] }
  await db.run(
    `INSERT INTO pr_watch (pr_url, snapshot, open, checked_at) VALUES (?, ?, 0, ?)`,
    pr,
    JSON.stringify(snapshot),
    hoursAgo(1),
  )
  await db.run(`INSERT INTO task_pr_dismissed (task_id, pr_url, at) VALUES (?, ?, ?)`, id, pr, hoursAgo(1))
  await db.close()
  return { id, title }
}

export interface Source {
  id: string
  name: string
}

/** A webhook the agent subscribes to, which delivered an event to it a minute ago. */
export async function seedSource(agentId: string, prefix: string): Promise<Source> {
  const db = openSeedDb()
  const id = `hook-${randomUUID().slice(0, 8)}`
  const name = unique(prefix)
  const [created, fired] = [hoursAgo(5), new Date(Date.now() - 60_000).toISOString()]
  await db.run(
    `INSERT INTO channel (id, name, preset, secret, created_at, updated_at, source)
      VALUES (?, ?, 'generic', ?, ?, ?, 'webhook')`,
    id,
    name,
    'e2e-secret-'.repeat(3),
    created,
    created,
  )
  await db.run(
    `INSERT INTO channel_subscription (channel_id, target, task_id, created_at) VALUES (?, 'task', ?, ?)`,
    id,
    agentId,
    created,
  )
  await db.run(
    `INSERT INTO channel_event (channel, dedupe_key, source, severity, title, detail, occurred_at, created_at)
      VALUES (?, 'seed', 'e2e', 'info', 'Build finished', '', ?, ?)`,
    id,
    fired,
    fired,
  )
  await db.run(
    `INSERT INTO channel_event_delivery (event_id, subscription_id, delivered_at)
      SELECT e.id, s.id, ? FROM channel_event e JOIN channel_subscription s ON s.channel_id = e.channel
      WHERE e.channel = ?`,
    fired,
    id,
  )
  await db.close()
  return { id, name }
}

const STEP = 22

/**
 * Points at the graph until the node card names `title`, since the canvas has no elements to
 * target; `act` hovers or taps a point. Returns the point that found it.
 */
export async function findNode(
  page: Page,
  title: string,
  act: (x: number, y: number) => Promise<void>,
): Promise<{ x: number; y: number } | null> {
  const box = await page.getByTestId('home-graph').boundingBox()
  if (box === null) {
    return null
  }
  const card = page.getByTestId('home-card').getByRole('heading', { name: title })
  const other = page.getByTestId('home-card').getByRole('button', { name: 'Close' })
  for (let y = box.y + STEP / 2; y < box.y + box.height; y += STEP) {
    for (let x = box.x + STEP / 2; x < box.x + box.width; x += STEP) {
      await act(x, y)
      if ((await card.count()) > 0) {
        return { x, y }
      }
      if ((await other.count()) > 0) {
        await other.click()
      }
    }
  }
  return null
}

/** A graph filter in Home's Show menu, which this opens. */
export async function graphFilter(page: Page, name: string): Promise<Locator> {
  await page.getByRole('toolbar', { name: 'Graph' }).getByRole('button', { name: 'Show' }).click()
  return page.getByRole('menuitemcheckbox', { name })
}
