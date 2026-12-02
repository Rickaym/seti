import { createHmac, randomUUID } from 'node:crypto'
import type { ChannelSecret, RuntimeEvent, WebhookChannelInfo } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import type * as Identity from '../mcp-identity.js'
import { inputText } from '../permission-requests.js'
import { permissionRequests } from '../store/permissions.js'
import { whatsappNames } from '../store/whatsapp-names.js'
import { api, data, quietTask } from '../threads/test-slack-kit.js'
import { chatInDelivery, chatsInAnswer, learnWhatsappChats } from './learn.js'
import { whatsappLookup } from './lookup.js'

vi.mock('../mcp-identity.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Identity>()),
  messagingService: async (server: string) => Promise.resolve(server === 'whatsapp' ? 'whatsapp' : null),
}))

const app = createApp()
const DAY = 24 * 3_600_000
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString()
const jid = (n: number) => `9055500${String(n).padStart(5, '0')}@s.whatsapp.net`

const listing = (tool: string, input: object, text: string, server = 'whatsapp'): RuntimeEvent[] => {
  const callId = randomUUID()
  const call = { callId, kind: 'mcp' as const, name: `mcp__${server}__${tool}`, input, mcp: { server, tool } }
  return [
    { v: 1, thread: '', type: 'tool.started', call },
    { v: 1, thread: '', type: 'tool.ended', callId, status: 'ok', result: { text, images: 0 } },
  ]
}

describe('chat names from the WhatsApp server answers', () => {
  it('reads list_chats, search_contacts and get_chat in each shape the server answers', () => {
    const chats = JSON.stringify([
      { jid: jid(1), name: 'Dana Kaya', is_group: false, last_message_time: '2026-12-01T10:00:00' },
      { jid: '120363000000000010@g.us', name: 'Ops team', last_message_time: null },
      { jid: jid(2), name: '905550000002' },
      { jid: '905550000003', name: 'Bare digits' },
      { jid: 'status@broadcast', name: 'Status' },
    ])
    expect(chatsInAnswer('list_chats', chats)).toEqual([
      { jid: jid(1), group: false, name: 'Dana Kaya', chatted: true },
      { jid: '120363000000000010@g.us', group: true, name: 'Ops team', chatted: false },
    ])
    const contacts = [
      JSON.stringify({ phone_number: '81234567890123', name: 'Ops Bot', jid: '81234567890123@lid' }, null, 2),
      JSON.stringify({ phone_number: '905550000004', name: 'Emre', jid: jid(4) }, null, 2),
    ].join('\n')
    expect(chatsInAnswer('search_contacts', contacts)).toEqual([
      { jid: '81234567890123@lid', group: false, name: 'Ops Bot', chatted: false },
      { jid: jid(4), group: false, name: 'Emre', chatted: false },
    ])
    const one = JSON.stringify({ result: [{ jid: jid(5), name: 'Ana', last_message_time: '2026-12-01' }] })
    expect(chatsInAnswer('get_chat', one)).toEqual([{ jid: jid(5), group: false, name: 'Ana', chatted: true }])
    expect(chatsInAnswer('list_chats', 'Error: bridge offline')).toEqual([])
  })

  it('learns only from the server proved WhatsApp, and only from answers that ended well', async () => {
    const task = await quietTask()
    const answer = JSON.stringify([{ jid: jid(10), name: 'Can', last_message_time: '2026-12-01' }])
    await learnWhatsappChats(task, listing('list_chats', {}, answer, 'whatsapp-mirror'))
    expect((await whatsappNames.of([jid(10)])).size).toBe(0)
    const [started, ended] = listing('list_chats', {}, answer)
    if (started === undefined || ended?.type !== 'tool.ended') {
      throw new Error('no events')
    }
    await learnWhatsappChats(task, [started, { ...ended, status: 'error' }])
    expect((await whatsappNames.of([jid(10)])).size).toBe(0)
    await learnWhatsappChats(task, listing('list_chats', {}, answer))
    expect((await whatsappNames.of([jid(10)])).get(jid(10))).toMatchObject({ name: 'Can', is_group: false })
  })
})

describe('whether a chat had a message before, from what the proved server answers', () => {
  const chatted = async (n: number) => (await whatsappLookup({ recipient: jid(n) })).get(jid(n))?.chatted

  it('a contact search names the person but leaves the send a first message', async () => {
    const task = await quietTask()
    const found = JSON.stringify([{ phone_number: '905550000080', name: 'Ilker', jid: jid(80) }])
    await learnWhatsappChats(task, listing('search_contacts', { query: 'Ilker' }, found))
    expect(await chatted(80)).toBe(false)
  })

  it.each([
    ['get_direct_chat_by_contact', 81, { jid: jid(81), name: 'Nil', last_message_time: '2026-11-30T09:00:00' }],
    ['get_contact_chats', 82, [{ jid: jid(82), name: 'Oya', last_message_time: '2026-11-30T09:00:00' }]],
    ['get_last_interaction', 83, { id: 'AB12', timestamp: '2026-11-30T09:00:00', chat_jid: jid(83), content: 'x' }],
    ['list_messages', 84, [{ id: 'AB13', timestamp: '2026-11-30T09:00:00', chat_jid: jid(84), content: 'x' }]],
  ])('%s showing the chat with a message marks it chatted', async (tool, n, answer) => {
    const task = await quietTask()
    const found = JSON.stringify([{ phone_number: String(n), name: `Person ${String(n)}`, jid: jid(n) }])
    await learnWhatsappChats(task, listing('search_contacts', { query: 'x' }, found))
    expect(await chatted(n)).toBe(false)
    await learnWhatsappChats(task, listing(tool, {}, JSON.stringify(answer)))
    expect(await chatted(n)).toBe(true)
  })

  it('a chat answer without a last message proves no chat', async () => {
    const task = await quietTask()
    const empty = JSON.stringify({ jid: jid(85), name: 'Tuna', last_message_time: null })
    await learnWhatsappChats(task, listing('get_direct_chat_by_contact', {}, empty))
    expect(await chatted(85)).toBe(false)
  })
})

describe('chat names from the bridge deliveries', () => {
  const base = { messageId: 'ABCDEF123', content: 'hi', isFromMe: false }

  it('a direct chat takes the bridge chat name, else the sender name; a group never a sender name', () => {
    const direct = { ...base, chatJID: jid(20), sender: '905550000020', chatName: 'Dana Kaya', senderName: 'D' }
    expect(chatInDelivery(direct)).toEqual({ jid: jid(20), group: false, name: 'Dana Kaya', chatted: true })
    expect(chatInDelivery({ ...direct, chatName: '905550000020' })?.name).toBe('D')
    expect(chatInDelivery({ ...direct, chatName: '', isFromMe: true })?.name).toBeNull()
    const group = { ...base, chatJID: '120363000000000020@g.us', sender: '905550000021', senderName: 'Emre' }
    expect(chatInDelivery({ ...group, chatName: 'Group 120363000000000020' })).toEqual({
      jid: '120363000000000020@g.us',
      group: true,
      name: null,
      chatted: true,
    })
    expect(chatInDelivery({ ...group, chatName: 'Ops team' })?.name).toBe('Ops team')
    expect(chatInDelivery({ text: 'not the bridge' })).toBeNull()
  })

  it('a signed delivery to a webhook teaches the name and that a message passed', async () => {
    const made = await data<ChannelSecret>(await api('POST', '/channels', { name: 'wa-learn', preset: 'generic' }))
    const channel: WebhookChannelInfo = made.channel
    const secret = made.secret ?? ''
    const body = JSON.stringify({ ...base, chatJID: jid(30), sender: '905550000030', chatName: 'Selin' })
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
    const res = await app.request(channel.path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-seti-signature': signature },
      body,
    })
    expect(res.status).toBe(200)
    const row = (await whatsappNames.of([jid(30)])).get(jid(30))
    expect(row).toMatchObject({ name: 'Selin', is_group: false })
    expect(row?.chatted_at).not.toBeNull()
  })
})

describe('what Seti makes of the names it keeps', () => {
  const learn = async (n: number, name: string, at: string, chatted = true) =>
    whatsappNames.learn([{ jid: jid(n), group: false, name, chatted }], 'test', at)

  it('a name seen long ago is stale, and a recent rename keeps the old name for a week', async () => {
    await learn(40, 'Old Friend', daysAgo(40))
    await learn(41, 'Dana K', daysAgo(20))
    await learn(41, 'Dana Kaya', daysAgo(2))
    await learn(42, 'Mert B', daysAgo(20))
    await learn(42, 'Mert Bey', daysAgo(9))
    const facts = await whatsappLookup({ recipient: jid(40), quoted_sender_jid: jid(41), sender_jid: jid(42) })
    expect(facts.get(jid(40))).toMatchObject({ staleSince: daysAgo(40).slice(0, 10), renamed: null })
    expect(facts.get(jid(41))).toMatchObject({
      name: 'Dana Kaya',
      renamed: { from: 'Dana K', on: daysAgo(2).slice(0, 10) },
    })
    expect(facts.get(jid(42))).toMatchObject({ name: 'Mert Bey', renamed: null, staleSince: null })
  })

  it('two chats of one name, or of names that read alike, are both flagged', async () => {
    await learn(50, 'Kerem Yilmaz', daysAgo(1))
    await learn(51, 'Kerem Yilmaz', daysAgo(1))
    await learn(52, 'Paypal Support', daysAgo(1))
    await learn(53, 'PayPa\u0406 Supp\u043Ert', daysAgo(1))
    await learn(54, 'Zeynep', daysAgo(1))
    const facts = await whatsappLookup({ recipient: jid(50), quoted_sender_jid: jid(53), sender_jid: jid(54) })
    expect(facts.get(jid(50))?.shared).toBe(true)
    expect(facts.get(jid(53))?.shared).toBe(true)
    expect(facts.get(jid(54))?.shared).toBe(false)
  })

  it('a sighting without a name keeps the known name and only notes the message', async () => {
    await learn(60, 'Ece', daysAgo(1), false)
    expect((await whatsappLookup({ recipient: jid(60) })).get(jid(60))?.chatted).toBe(false)
    await whatsappNames.learn([{ jid: jid(60), group: false, name: null, chatted: true }], 'test', daysAgo(0))
    expect((await whatsappLookup({ recipient: jid(60) })).get(jid(60))).toMatchObject({ name: 'Ece', chatted: true })
  })

  it('words a waiting send again once its chat is named', async () => {
    const task = await quietTask()
    const tool = 'mcp__whatsapp__send_message'
    const input = { recipient: jid(70), message: 'Running late' }
    const request = await permissionRequests.open({
      id: randomUUID(),
      task_id: task,
      tool_name: tool,
      kind: 'tool',
      summary: 'send',
      input: inputText(input),
      reason: null,
      suggestions: [],
      editable: true,
      timeout_minutes: 0,
    })
    expect(request.plain).toBeNull()
    const answer = JSON.stringify([{ jid: jid(70), name: 'Burak', last_message_time: '2026-12-01' }])
    await learnWhatsappChats(task, listing('list_chats', {}, answer))
    expect((await permissionRequests.get(request.id))?.plain).toMatchObject({
      actions: [{ text: 'Message Burak on WhatsApp', detail: '+905550000070' }],
      quick: true,
      message: 'Running late',
    })
  })
})
