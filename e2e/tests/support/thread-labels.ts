import type { Page } from '@playwright/test'
import { openAgentSettings } from './agent-settings.js'
import { openSeedDb } from './db.js'
import { expect } from './fixtures.js'
import { seedFollower } from './slack-settings.js'
import { shot } from './thread-replies.js'

/** A Slack ts from two hours ago, so the thread it starts began today. */
const earlierToday = () => `${String(Math.floor(Date.now() / 1000) - 7200)}.000200`

/**
 * An agent following #deploys three ways: an old thread, a thread started today and the whole
 * channel, so two threads share one channel.
 */
export async function seedThreeFollows(title: string, channel: string): Promise<string> {
  const id = await seedFollower(title, channel)
  const db = openSeedDb()
  const at = new Date().toISOString()
  const today = earlierToday()
  for (const thread of [today, channel]) {
    await db.run(
      `INSERT INTO thread_follow (task_id, service, space, container, thread, since, url, last_sent_at,
         last_activity_at, created_at) VALUES (?, 'slack', 'acme', ?, ?, ?, NULL, ?, ?, ?)`,
      id,
      channel,
      thread,
      today,
      at,
      at,
      at,
    )
  }
  await db.close()
  return id
}

/** Each follow of #deploys reads apart: the channel alone, and each thread by when it started. */
export async function expectFollowsApart(page: Page, id: string, tap: boolean): Promise<void> {
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Team')
  const threads = page.getByTestId('task-threads')
  await expect(threads.getByRole('listitem')).toHaveCount(3)
  const places = await threads.getByTestId('thread-place').allInnerTexts()
  expect(new Set(places).size).toBe(3)
  expect(places.filter((place) => place === '#deploys')).toHaveLength(1)
  expect(places.filter((place) => place.startsWith('#deploys, thread '))).toHaveLength(2)
  await shot(page, 'threads-apart')
  if (!tap) {
    const thread = threads.getByTestId('thread-place').filter({ hasText: 'thread' }).first()
    await thread.hover()
    await expect(page.getByRole('tooltip')).toContainText('A thread in')
    await expect(page.getByRole('tooltip')).toContainText('started')
  }
  const stops = threads.getByRole('button', { name: /^Stop following #deploys, thread / })
  await expect(stops).toHaveCount(2)
  await (tap ? stops.first().tap() : stops.first().click())
  await expect(threads.getByRole('listitem')).toHaveCount(2)
  await expect(threads.getByRole('button', { name: 'Stop following #deploys', exact: true })).toHaveCount(1)
}
