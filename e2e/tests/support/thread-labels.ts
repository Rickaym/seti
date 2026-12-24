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

/** Stores the name Seti learned for a WhatsApp chat, as a listing of the WhatsApp server gives it. */
async function nameChat(jid: string, name: string): Promise<void> {
  const db = openSeedDb()
  const at = new Date().toISOString()
  await db.run(
    `INSERT INTO whatsapp_name (jid, is_group, name, name_key, source, first_seen, last_seen)
       VALUES (?, ? LIKE '%@g.us', ?, ?, 'e2e', ?, ?) ON CONFLICT (jid) DO UPDATE SET name = excluded.name`,
    jid,
    jid,
    name,
    name.toLowerCase(),
    at,
    at,
  )
  await db.close()
}

/**
 * An agent following a named WhatsApp group, a named direct chat and a Gmail thread, with one
 * reply update from the group; returns the agent and the Gmail thread id, whose subject the
 * page's answer supplies.
 */
export async function seedTitledFollows(title: string, tail: string): Promise<{ id: string; mail: string }> {
  const id = await seedFollower(title, `C0E2ETITLE${tail}`)
  const group = `1203630000000${tail}@g.us`
  const chat = `4917000000${tail}@s.whatsapp.net`
  const mail = `19ae4c0fe2e0000${tail}`
  await nameChat(group, 'Team lunch')
  await nameChat(chat, 'Dana')
  const db = openSeedDb()
  const at = new Date().toISOString()
  for (const [service, place] of [
    ['whatsapp', group],
    ['whatsapp', chat],
    ['gmail', mail],
  ] as const) {
    await db.run(
      `INSERT INTO thread_follow (task_id, service, space, container, thread, since, url, last_sent_at,
         last_activity_at, created_at, lifetime) VALUES (?, ?, '', ?, ?, ?, NULL, ?, ?, ?, 'kept')`,
      id,
      service,
      place,
      place,
      at,
      at,
      at,
      at,
    )
  }
  await db.run(
    `INSERT INTO task_message (task_id, kind, payload, outward, created_at)
     SELECT f.task_id, 'input', json_build_object('source', 'thread', 'kind', 'reply', 'subject', 'Dana',
       'title', 'Dana replied in a WhatsApp group', 'body', 'Thursday works', 'url', NULL, 'service', 'whatsapp',
       'channel', f.container, 'thread', f.thread, 'message', '3EB0E2E000000001', 'from', '491700000099',
       'bot', false, 'follow_id', f.id, 'received_at', ?::text)::text, '[]', ?
     FROM thread_follow f WHERE f.task_id = ? AND f.container = ?`,
    at,
    at,
    id,
    group,
  )
  await db.close()
  return { id, mail }
}

/** The Gmail thread's subject, as Seti holds it after its reader or the agent's send saw it. */
async function withSubject(page: Page, mail: string, subject: string): Promise<void> {
  await page.route(/\/api\/tasks\/[^/]+\/threads$/, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { data: { thread: string; title: string | null }[] }
    const data = body.data.map((row) => (row.thread === mail ? { ...row, title: subject } : row))
    await route.fulfill({ response: answer, json: { ...body, data } })
  })
}

/** Each titled follow reads by its name with its kind beside it, the full title in its tooltip. */
export async function expectTitledFollows(page: Page, follows: { id: string; mail: string }, tap: boolean) {
  const subject = 'Offsite venue for the spring planning days with the whole team and guests'
  await withSubject(page, follows.mail, subject)
  await page.goto(`/#agents/${follows.id}`)
  await openAgentSettings(page, 'Team')
  const threads = page.getByTestId('task-threads')
  const rows = threads.getByRole('listitem')
  await expect(rows.filter({ hasText: 'Team lunch' }).getByTestId('thread-kind')).toHaveText('WhatsApp group')
  await expect(rows.filter({ hasText: 'Dana' }).getByTestId('thread-kind')).toHaveText('WhatsApp chat')
  const mail = rows.filter({ has: page.getByTestId('thread-place').filter({ hasText: 'Offsite venue' }) })
  await expect(mail.getByTestId('thread-kind')).toHaveText('Gmail')
  await expect(threads.getByTestId('thread-place').filter({ hasText: 'Gmail thread' })).toHaveCount(0)
  await shot(page, 'threads-titled')
  if (!tap) {
    await mail.getByTestId('thread-place').hover()
    await expect(page.getByRole('tooltip')).toContainText(`Gmail: ${subject}. The thread ${follows.mail}`)
  }
  await expect(threads.getByRole('button', { name: 'Stop following Team lunch' })).toBeVisible()
}

/** The reply update from the named group reads by the group's name in the agent's transcript. */
export async function expectNamedReply(page: Page, id: string): Promise<void> {
  await page.goto(`/#agents/${id}`)
  const update = page.getByRole('main').locator('[data-kind="input"][data-input="thread"]')
  await expect(update.getByTestId('thread-update-title')).toHaveText('Dana replied in the WhatsApp group "Team lunch"')
  await shot(page, 'thread-reply-named')
}
