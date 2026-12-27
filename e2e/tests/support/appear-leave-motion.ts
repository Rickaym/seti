import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { unique } from './fixtures.js'
import { requestsGroup } from './requests.js'

interface MotionSeen {
  /** Rows that unfolded from nothing as they arrived. */
  arrivals: number
  /** Counts that popped on a new value. */
  pops: number
  /** What was seen leaving in place: a request card, a toast card, the phone's notice line. */
  leaving: string[]
  /** CSS animations that started on the phone's notice line. */
  lineAnimations: number
}

declare global {
  interface Window {
    setiMotion?: MotionSeen
  }
}

/** Records the page's arrivals, count pops and leaving parts, before its own scripts run. */
function recordMotion(): void {
  const seen: MotionSeen = { arrivals: 0, pops: 0, leaving: [], lineAnimations: 0 }
  window.setiMotion = seen
  const { animate } = Element.prototype as {
    animate: (this: Element, ...args: Parameters<Element['animate']>) => Animation
  }
  Element.prototype.animate = function (this: Element, keyframes, options) {
    const frames = Array.isArray(keyframes) ? keyframes : []
    const [first] = frames
    if (first?.height === '0px' || first?.width === '0px') {
      seen.arrivals += 1
    } else if (frames.some((frame) => String(frame.transform).startsWith('translateY'))) {
      seen.pops += 1
    }
    return animate.call(this, keyframes, options)
  }
  const kinds: Record<string, string> = {
    card: '[data-leaving] [data-request-card]',
    toast: '[data-leaving] [data-notice="toast"]',
    line: '[data-notice-line][data-leaving]',
  }
  const watch = () => {
    for (const [kind, selector] of Object.entries(kinds)) {
      if (!seen.leaving.includes(kind) && document.querySelector(selector) !== null) {
        seen.leaving.push(kind)
      }
    }
  }
  document.addEventListener('animationstart', (event) => {
    if (event.target instanceof Element && event.target.matches('[data-notice-line]')) {
      seen.lineAnimations += 1
    }
  })
  document.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(watch).observe(document.body, { subtree: true, childList: true, attributes: true })
  })
}

export async function probeMotion(page: Page): Promise<void> {
  await page.addInitScript(recordMotion)
}

export const motionSeen = async (page: Page): Promise<MotionSeen> =>
  page.evaluate(() => window.setiMotion ?? { arrivals: 0, pops: 0, leaving: [], lineAnimations: 0 })

/** An idle agent with two host requests waiting; returns its title. */
export async function seedTwoRequests(): Promise<string> {
  const db = openSeedDb()
  const taskId = randomUUID()
  const title = unique('Leaving rows')
  const now = Date.now()
  await db.idleTask(taskId, title, paths.checkout, new Date(now - 60_000).toISOString())
  await db.run(`UPDATE task SET blocked = ? WHERE id = ?`, 'Asks for access', taskId)
  const expires = new Date(now + 24 * 60 * 60_000).toISOString()
  for (const [index, host] of ['first.leaving.example.com', 'second.leaving.example.com'].entries()) {
    const change = JSON.stringify({ kind: 'allow_host', host, port: 443 })
    await db.run(
      `INSERT INTO change_request (id, task_id, change, change_key, reason, profile_id, state, created_at, expires_at)
        VALUES (?, ?, ?, ?, 'The tests reach it.', 'default', 'pending', ?, ?)`,
      randomUUID(),
      taskId,
      change,
      change,
      new Date(now - 30_000 + index * 1000).toISOString(),
      expires,
    )
  }
  await db.close()
  return title
}

/** The agent's request cards on the Requests page, a leaving one included. */
export const requestCards = (page: Page, title: string): Locator =>
  requestsGroup(page, title).locator('[data-request-card]')

/** The Access section's count beside its heading. */
export const accessCount = (page: Page): Locator =>
  page
    .getByRole('main')
    .getByRole('region', { name: 'Access', exact: true })
    .getByRole('heading')
    .locator('span')
    .last()
