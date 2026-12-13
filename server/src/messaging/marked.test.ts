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
    })
  })

  it("places a send the user sorted by the target service's answer, and nothing else", () => {
    const link = 'Posted: https://acme.slack.com/archives/C0E2ETEAMCR/p1796235705689969'
    expect(slack.sentIn('post_note', { thread_id: '1796235700.000100' }, link)).toMatchObject({
      container: 'C0E2ETEAMCR',
      thread: '1796235700.000100',
      message: '1796235705.689969',
    })
    expect(slack.sentIn('do_thing', {}, link)).toBeNull()
    expect(slack.sentIn('list_rooms', {}, link)).toBeNull()
    expect(mail.sentIn('post_note', { room: 'ops@example.com' }, link)).toBeNull()
    const group = '120363000000000001@g.us'
    expect(chat.sentIn('post_note', { room: group }, '{"success":true}')).toMatchObject({ container: group })
    expect(chat.sentIn('post_note', { room: group }, '{"success":false}')).toBeNull()
  })
})
