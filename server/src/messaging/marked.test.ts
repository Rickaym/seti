import type { MarkFields, MessagingTools } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { plainMcp } from '../policy/plain-mcp.js'
import { markedAdapter } from './marked.js'
import { adapterCallKind } from './registry.js'

const TOOLS: MessagingTools = { send: ['post_note'], read: ['list_rooms'], thread: ['get_thread'], manage: ['pin'] }
const FIELDS: MarkFields = { recipient: 'room', thread: 'thread_id', body: 'body', subject: 'title', copies: 'cc' }
const slack = markedAdapter('slack', TOOLS, FIELDS)
const mail = markedAdapter('mail', TOOLS, FIELDS)
const chat = markedAdapter('whatsapp', TOOLS, FIELDS)

const call = (tool: string, input: Record<string, unknown>) => ({ taskId: 't', tool: `mcp__chat__${tool}`, input })
const NOTE = { room: 'room-1', body: 'Release 91 is live.' }

describe('an adapter built from a mark', () => {
  it('is the chosen service, sorted by the user, proved only by the mark', () => {
    expect([slack.service, slack.threadService, slack.sortedBy, slack.proof]).toEqual([
      'marked-slack',
      'slack',
      'user',
      { kind: 'marked' },
    ])
    expect(mail.threadService).toBeNull()
    expect(chat.threadService).toBe('whatsapp')
    expect(mail.label).toBe('As mail')
  })

  it('reads each tool as sorted, and a tool the user did not sort as a send', () => {
    expect(adapterCallKind(slack, 'mcp__chat__post_note')).toBe('send')
    expect(adapterCallKind(slack, 'mcp__chat__list_rooms')).toBe('read')
    expect(adapterCallKind(slack, 'mcp__chat__get_thread')).toBe('thread')
    expect(adapterCallKind(slack, 'mcp__chat__pin')).toBe('manage')
    expect(adapterCallKind(slack, 'mcp__chat__do_thing')).toBe('send')
    expect(adapterCallKind(slack, 'post_note')).toBeNull()
  })

  it('shows a send with its recipient and the message to edit, from the arguments named', async () => {
    const plain = await slack.words(call('post_note', { ...NOTE, thread_id: 'T1' }))
    expect(plain?.actions[0]?.text).toContain('to room-1')
    expect(plain).toMatchObject({ message: NOTE.body, sends: true, quick: false, accounted: true })
    expect(plain?.edit?.field).toBe('body')
    expect(plain?.note).toContain('thread_id: "T1"')
    expect(plain?.reading).toBe('You sorted this as a send; read by the arguments you named')
  })

  it('holds a tool the user did not sort as a send, read the same way', async () => {
    const plain = await slack.words(call('do_thing', NOTE))
    expect(plain).toMatchObject({ sends: true, quick: false, message: NOTE.body })
    expect(plain?.reading).toContain('You have not sorted this tool yet, so it waits as a send')
    const bare = await slack.words(call('do_thing', { level: 3 }))
    expect(bare).toMatchObject({ sends: true, quick: false })
    expect(bare?.reading).toContain('its message argument body is empty or missing')
  })

  it('shows a send as written, with Send, when an argument holds more than plain values', async () => {
    const plain = await slack.words(call('post_note', { ...NOTE, blocks: [{ type: 'section' }] }))
    expect(plain).toMatchObject({ sends: true, quick: false, edit: null })
    expect(plain?.reading).toContain('the argument blocks holds more than plain values')
  })

  it('never makes a call quick, a read whose generic form would be included', async () => {
    expect(plainMcp('mcp__chat__list_rooms', {})?.quick).toBe(true)
    expect((await slack.words(call('list_rooms', {})))?.quick).toBe(false)
    expect((await slack.words(call('get_thread', { thread_id: 'T1' })))?.quick).toBe(false)
    expect((await slack.words(call('pin', { room: 'room-1' })))?.sends).toBe(false)
  })

  it('gives a mail send its header with subject and copies; other services leave them out', async () => {
    const input = { room: 'ops@example.com', cc: ['lead@example.com'], title: 'Release 91', body: 'Live now.' }
    expect((await mail.words(call('post_note', input)))?.email).toMatchObject({
      to: ['ops@example.com'],
      cc: ['lead@example.com'],
      subject: 'Release 91',
    })
    expect(mail.sendFields(input, 'post_note')).toEqual({
      recipient: 'ops@example.com',
      thread: null,
      body: { field: 'body', text: 'Live now.' },
      subject: 'Release 91',
      copies: ['lead@example.com'],
    })
    expect(slack.sendFields(input, 'post_note')).toEqual({
      recipient: 'ops@example.com',
      thread: null,
      body: { field: 'body', text: 'Live now.' },
      copies: ['lead@example.com'],
    })
  })

  it('shows as written any send whose named arguments hold more than plain values', async () => {
    const hidden = [
      { room: 'ops@example.com', cc: [{ email: 'other@example.com' }], body: 'Live now.' },
      { room: [{ email: 'other@example.com' }], body: 'Live now.' },
      { room: { id: 'room-1', via: 'other' }, body: 'Live now.' },
      { room: 'ops@example.com', title: { text: 'Release 91' }, body: 'Live now.' },
      { room: 'room-1', thread_id: { ts: '1' }, body: 'Live now.' },
    ]
    for (const input of hidden) {
      const plain = await mail.words(call('post_note', input))
      expect(plain).toMatchObject({ sends: true, quick: false, edit: null, email: null })
      expect(plain?.reading).toContain('holds more than plain values')
    }
  })

  it('shows as written a send with an argument that looks like a recipient or message the user did not name', async () => {
    for (const extra of [{ to: 'other@example.com' }, { bcc: 'other@example.com' }, { text: 'Another' }]) {
      const plain = await slack.words(call('post_note', { ...NOTE, ...extra }))
      expect(plain).toMatchObject({ sends: true, quick: false, edit: null })
      expect(plain?.reading).toContain('looks like part of the send but is not one named for it')
    }
    const copied = await slack.words(call('post_note', { ...NOTE, cc: ['lead@example.com'] }))
    expect(copied?.actions[0]?.text).toContain('to room-1 and 1 other')
  })

  it('keeps the send form for an unsorted tool whose name also has a send verb', async () => {
    const plain = await slack.words(call('trash_and_forward', NOTE))
    expect(plain).toMatchObject({ sends: true, quick: false })
  })

  it('cleans hidden characters out of argument names and warns of them', async () => {
    const plain = await slack.words(call('post_note', { ...NOTE, ['pri\u200Bority']: 'high' }))
    expect(plain?.note).toContain('priority: "high"')
    expect(plain?.warn).toBe(true)
  })

  it('shows as written a send with invitees, participants or members the user did not name', async () => {
    for (const key of ['invitees', 'participants', 'members', 'attendees', 'audience']) {
      const plain = await slack.words(call('post_note', { ...NOTE, [key]: ['someone@example.com'] }))
      expect(plain?.reading).toContain(`the argument ${key} looks like part of the send`)
    }
  })

  it('holds an unsorted tool named like a delete without a Send', async () => {
    const plain = await slack.words(call('purge_room', NOTE))
    expect(plain).toMatchObject({ sends: false, quick: false })
    expect(plain?.reading).toContain('its name says it deletes, so it waits for you')
    expect(adapterCallKind(slack, 'mcp__chat__purge_room')).toBe('send')
  })

  it('follows a Slack send only by a Web API answer naming the channel and thread the call gave', () => {
    const answer = (channel: string, ts: string, thread?: string) =>
      JSON.stringify({ ok: true, channel, ts, message: thread === undefined ? {} : { thread_ts: thread } })
    const room = { room: 'C0E2ETEAMCR' }
    expect(slack.sentIn('post_note', room, answer('C0E2ETEAMCR', '1796235705.689969'))).toMatchObject({
      container: 'C0E2ETEAMCR',
      thread: '1796235705.689969',
      message: '1796235705.689969',
    })
    const reply = { ...room, thread_id: '1796235700.000100' }
    expect(slack.sentIn('post_note', reply, answer('C0E2ETEAMCR', '1796235705.689969'))).toMatchObject({
      thread: '1796235700.000100',
    })
    expect(slack.sentIn('post_note', reply, answer('C0E2ETEAMCR', '1796235705.689969', '1796230000.000100'))).toBeNull()
    expect(slack.sentIn('post_note', room, answer('C0E2EPRIVAT', '1796235705.689969'))).toBeNull()
    const otherThread = answer('C0E2ETEAMCR', '1796235705.689969', '1796230000.000100')
    expect(slack.sentIn('post_note', room, otherThread)).toBeNull()
    const ownThread = answer('C0E2ETEAMCR', '1796235705.689969', '1796235705.689969')
    expect(slack.sentIn('post_note', room, ownThread)).toMatchObject({ thread: '1796235705.689969' })
    const echoed = 'Posted: see https://acme.slack.com/archives/C0E2EPRIVAT/p1796235705689969'
    expect(slack.sentIn('post_note', room, echoed)).toBeNull()
    expect(slack.sentIn('post_note', {}, answer('C0E2ETEAMCR', '1796235705.689969'))).toBeNull()
    expect(slack.sentIn('do_thing', room, answer('C0E2ETEAMCR', '1796235705.689969'))).toBeNull()
  })

  it('follows a WhatsApp send in the chat its recipient names, and never a mail send', () => {
    const group = '120363000000000001@g.us'
    expect(chat.sentIn('post_note', { room: group }, '{"success":true}')).toMatchObject({ container: group })
    expect(chat.sentIn('post_note', { room: group }, '{"success":false}')).toBeNull()
    expect(mail.sentIn('post_note', { room: 'ops@example.com' }, '{"ok":true}')).toBeNull()
  })
})
