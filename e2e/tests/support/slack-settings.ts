import type { APIRequestContext, Page } from '@playwright/test'
import { openAgentSettings } from './agent-settings.js'
import { openSeedDb } from './db.js'
import { expect } from './fixtures.js'
import { danaReplies, seedThreadAgent, shot, slackWebhook } from './thread-replies.js'

const HOUR_MS = 3_600_000
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString()

/**
 * An agent following one Slack thread in a channel Seti knows by name, last active two and a half
 * hours ago, and a thread whose follow ended an hour ago without the sweep having run.
 */
export async function seedFollower(title: string, channel: string): Promise<string> {
  const id = await seedThreadAgent(title, channel)
  const db = openSeedDb()
  const active = hoursAgo(2.5)
  await db.run(`UPDATE thread_follow SET last_activity_at = ?, created_at = ? WHERE task_id = ?`, active, active, id)
  await db.run(
    `INSERT INTO thread_follow (task_id, service, space, container, thread, since, url, last_sent_at,
       last_activity_at, created_at) VALUES (?, 'slack', 'acme', 'C0E2EENDED1', '1700000000.000100',
       '1700000000.000100', NULL, ?, ?, ?)`,
    id,
    hoursAgo(25),
    hoursAgo(25),
    hoursAgo(25),
  )
  await db.run(
    `INSERT INTO slack_name (id, kind, name, source, learned_at) VALUES (?, 'channel', 'deploys', 'e2e', ?)
     ON CONFLICT (id) DO NOTHING`,
    channel,
    new Date().toISOString(),
  )
  await db.close()
  return id
}

/** The agent's Team tab lists the live thread by name with when it ends; Stop removes it. */
export async function stopFollowedThread(page: Page, id: string, tap: boolean): Promise<void> {
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Team')
  const threads = page.getByTestId('task-threads')
  await expect(threads).toContainText('#deploys')
  await expect(threads).toContainText('replies: 0')
  await expect(threads.getByRole('listitem')).toHaveCount(1)
  await expect(threads).toContainText('ends in 21 h')
  await shot(page, 'threads')
  const stop = threads.getByRole('button', { name: 'Stop following #deploys' })
  await (tap ? stop.tap() : stop.click())
  await expect(page.getByTestId('task-threads')).toHaveCount(0)
}

/**
 * A new Slack webhook shows both switches off and no hint; turning Threads on brings DMs and says
 * no message event came yet, until one does.
 */
export async function expectRepliesRow(
  page: Page,
  request: APIRequestContext,
  { baseURL, name, tap }: { baseURL: string; name: string; tap: boolean },
): Promise<string> {
  const { channel } = await slackWebhook(request, name)
  await page.goto('/#settings/channels')
  const card = () => page.getByRole('main').getByRole('region', { name })
  const threads = card().getByRole('switch', { name: `${name} thread replies` })
  const dms = card().getByRole('switch', { name: `${name} DM replies` })
  await expect(threads).not.toBeChecked()
  await expect(dms).not.toBeChecked()
  await expect(card().getByTestId('no-message-events')).toHaveCount(0)
  await threads.scrollIntoViewIfNeeded()
  await shot(page, 'webhook-replies-off')
  await (tap ? threads.tap() : threads.click())
  await expect(threads).toBeChecked()
  await expect(dms).toBeChecked()
  await expect(card().getByTestId('no-message-events')).toContainText('No message events yet')
  await shot(page, 'webhook-replies-on')
  await (tap ? dms.tap() : dms.click())
  await expect(dms).not.toBeChecked()
  await danaReplies(baseURL, channel.path, 'C0E2ENOBODY', 'A message nobody follows')
  await page.reload()
  await expect(card().getByRole('switch', { name: `${name} thread replies` })).toBeChecked()
  await expect(card().getByTestId('no-message-events')).toHaveCount(0)
  return channel.id
}
