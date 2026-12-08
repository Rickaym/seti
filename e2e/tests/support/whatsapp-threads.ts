import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import type { ChannelInfo, ChannelSecret } from '@seti/shared'
import { openAgentSettings } from './agent-settings.js'
import { openSeedDb } from './db.js'
import { expect } from './fixtures.js'
import { expectFitsPhone } from './phone-layout.js'
import { seedThreadAgent, shot } from './thread-replies.js'

/** A generic webhook the fake WhatsApp bridge posted one message to; delete it when done. */
export async function bridgeWebhook(request: APIRequestContext, baseURL: string, name: string): Promise<string> {
  const created = await request.post('/api/channels', { data: { name, preset: 'generic' } })
  expect(created.ok()).toBe(true)
  const { channel, secret } = ((await created.json()) as { data: ChannelSecret }).data
  const sent = await fetch(new URL(channel.path, baseURL), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret ?? ''}` },
    body: JSON.stringify({
      sender: '491709999999',
      senderName: 'Dana',
      content: 'Thursday works',
      chatJID: '491709999999@s.whatsapp.net',
      isFromMe: false,
      messageId: `3EB0${randomUUID().replaceAll('-', '').slice(0, 16)}`,
    }),
  })
  expect(sent.status).toBe(200)
  return channel.id
}

/** The bridge's card shows Groups and Chats off; turning Groups on turns Chats on too. */
export async function expectWhatsappSwitches(page: Page, name: string, tap: boolean): Promise<void> {
  await page.goto('/#settings/channels')
  const card = page.getByRole('main').getByRole('region', { name })
  const groups = card.getByRole('switch', { name: `${name} group replies` })
  const chats = card.getByRole('switch', { name: `${name} chat replies` })
  await expect(groups).not.toBeChecked()
  await expect(chats).not.toBeChecked()
  await expect(card).toContainText('After an agent writes in a WhatsApp chat')
  await groups.scrollIntoViewIfNeeded()
  await shot(page, 'whatsapp-switches-off')
  await (tap ? groups.tap() : groups.click())
  await expect(groups).toBeChecked()
  await expect(chats).toBeChecked()
  await shot(page, 'whatsapp-switches-on')
}

/** An agent following one WhatsApp chat, last written in an hour ago. */
export async function seedChatFollower(title: string, number: string): Promise<string> {
  return seedWhatsappFollower(title, `${number}@s.whatsapp.net`)
}

/** An agent following one WhatsApp chat or group by its own send an hour ago, for a day. */
async function seedWhatsappFollower(title: string, chat: string): Promise<string> {
  const id = await seedThreadAgent(title, `C0WA${chat.split('@')[0]?.slice(-7) ?? ''}`)
  const at = new Date(Date.now() - 3_600_000 + 60_000).toISOString()
  const db = openSeedDb()
  await db.run(
    `INSERT INTO thread_follow (task_id, service, space, container, thread, since, url, last_sent_at,
       last_activity_at, created_at) VALUES (?, 'whatsapp', '', ?, ?, ?, NULL, ?, ?, ?)`,
    id,
    chat,
    chat,
    at,
    at,
    at,
    at,
  )
  await db.run(
    `UPDATE thread_follow SET stopped_at = ?, stop_reason = 'user' WHERE task_id = ? AND service = 'slack'`,
    at,
    id,
  )
  await db.close()
  return id
}

/** The Team tab lists the chat by number with when it ends; Stop removes it. */
export async function stopFollowedChat(page: Page, id: string, number: string, tap: boolean): Promise<void> {
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Team')
  const threads = page.getByTestId('task-threads')
  await expect(threads).toContainText(`WhatsApp +${number}`)
  await expect(threads).toContainText('ends in 23 h')
  await shot(page, 'whatsapp-followed')
  const stop = threads.getByRole('button', { name: `Stop following WhatsApp +${number}` })
  await (tap ? stop.tap() : stop.click())
  await expect(page.getByTestId('task-threads')).toHaveCount(0)
}

/** Turns Chats and Groups off on every WhatsApp webhook, so no chat's reply has a way in. */
async function noChatReplies(request: APIRequestContext): Promise<void> {
  const listed = await request.get('/api/channels')
  expect(listed.ok()).toBe(true)
  for (const channel of ((await listed.json()) as { data: ChannelInfo[] }).data) {
    if (channel.source === 'webhook' && channel.threads?.service === 'whatsapp') {
      const off = await request.put(`/api/channels/${channel.id}/threads`, { data: { replies: false, dms: false } })
      expect(off.ok()).toBe(true)
    }
  }
}

async function chatsLine(page: Page, id: string, number: string) {
  await page.goto(`/#agents/${id}`)
  const dialog = await openAgentSettings(page, 'Team')
  await expect(dialog.getByTestId('task-threads')).toContainText(`WhatsApp +${number}`)
  return dialog.getByTestId('replies-need-webhook')
}

/** A followed chat's row says replies need Chats on, until a WhatsApp webhook has it on. */
export async function expectChatsNeeded(
  page: Page,
  request: APIRequestContext,
  { baseURL, name, number, tap }: { baseURL: string; name: string; number: string; tap: boolean },
): Promise<void> {
  const id = await seedChatFollower(`${name} agent`, number)
  const line = page.getByTestId('replies-need-webhook')
  await expect(async () => {
    await noChatReplies(request)
    await expect(await chatsLine(page, id, number)).toHaveText('Replies need Chats on', { timeout: 3000 })
  }).toPass()
  if (!tap) {
    await line.hover()
    await expect(page.getByRole('tooltip')).toContainText('only while Chats is on for the WhatsApp webhook')
  }
  await shot(page, 'whatsapp-chats-needed')
  if (tap) {
    await expectFitsPhone(page, 'a followed WhatsApp chat saying replies need Chats on')
  }
  await (tap ? line.tap() : line.click())
  await expect(page).toHaveURL(/#settings\/channels$/)
  await page.reload()

  const webhook = await bridgeWebhook(request, baseURL, `${name} webhook`)
  try {
    const on = await request.put(`/api/channels/${webhook}/threads`, { data: { dms: true } })
    expect(on.ok()).toBe(true)
    await expect(await chatsLine(page, id, number)).toHaveCount(0)
  } finally {
    await request.delete(`/api/channels/${webhook}`)
  }
}

/** A group the agent wrote in takes replies; kept from its menu, it takes all messages. */
export async function keepFollowedGroup(page: Page, group: string, tap: boolean): Promise<void> {
  const id = await seedWhatsappFollower(`Group keeper ${randomUUID().slice(0, 8)}`, group)
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Team')
  const row = page.getByTestId('task-threads').getByRole('listitem').filter({ hasText: 'WhatsApp group' })
  await expect(row).toContainText('replies: 0,')
  if (!tap) {
    await row.getByTestId('thread-replies').hover()
    await expect(page.getByRole('tooltip')).toContainText('Set it to Kept to take every message')
  }
  await shot(page, 'whatsapp-group-replies')
  const menu = page.getByRole('button', { name: 'How long WhatsApp group stays followed' })
  await (tap ? menu.tap() : menu.click())
  const kept = page.getByRole('menuitemradio', { name: /^Kept/ })
  await (tap ? kept.tap() : kept.click())
  await expect(row).toContainText('all messages: 0 (10 an hour at most)')
  await expect(row).toContainText('kept')
  await shot(page, 'whatsapp-group-all-messages')
  if (tap) {
    await expectFitsPhone(page, 'a kept WhatsApp group taking all messages')
  }
}
