import { describe, expect, it } from 'vitest'
import { declaresSend, readSend, type SendReading, type ToolDeclaration } from './send-reading.js'

type Props = Record<string, Record<string, unknown>>

const schema = (properties: Props, required: string[] = []) => ({ type: 'object', properties, required })
const text = (description = '') => ({ type: 'string', description })
const list = (description = '') => ({ type: 'array', items: { type: 'string' }, description })

const tool = (name: string, properties: Props | null, more: Partial<ToolDeclaration> = {}): ToolDeclaration => ({
  name,
  description: '',
  readOnly: null,
  schema: properties === null ? null : schema(properties),
  seen: true,
  ...more,
})

interface Row {
  what: string
  declaration: ToolDeclaration
  input: Record<string, unknown>
  reads: Partial<Extract<SendReading, { read: true }>> | { read: false; why: string | null }
}

const MAIL = {
  to: list('Recipient addresses'),
  cc: list(),
  bcc: list(),
  subject: text(),
  body: text('Plain text body'),
}

const ROWS: Row[] = [
  {
    what: 'a mail server send with To, Cc, a subject and a body',
    declaration: tool('send_email', MAIL),
    input: { to: ['a@example.com'], cc: ['b@example.com'], subject: 'Hi', body: 'Text' },
    reads: {
      read: true,
      body: 'body',
      subject: 'subject',
      recipients: [
        { field: 'to', role: 'to' },
        { field: 'cc', role: 'cc' },
      ],
      others: [],
    },
  },
  {
    what: 'a JMAP-style mail send with camelCase text and HTML bodies',
    declaration: tool('email_send', { toAddress: text(), subject: text(), textBody: text(), htmlBody: text() }),
    input: { toAddress: 'a@example.com', subject: 'Hi', textBody: 'Text', htmlBody: '<p>Text</p>' },
    reads: { read: true, body: 'textBody', html: 'htmlBody', recipients: [{ field: 'toAddress', role: 'to' }] },
  },
  {
    what: 'a mail reply that names the message it answers',
    declaration: tool('reply_to_email', { email_id: text(), body: text(), reply_all: { type: 'boolean' } }),
    input: { email_id: 'm-1', body: 'Thanks', reply_all: false },
    reads: { read: true, body: 'body', recipients: [{ field: 'email_id', role: 'on' }], others: ['reply_all'] },
  },
  {
    what: 'a Graph-style mail send whose message is one nested object',
    declaration: tool('send_mail', { message: { type: 'object' }, saveToSentItems: { type: 'boolean' } }),
    input: { message: { subject: 'Hi', toRecipients: [] }, saveToSentItems: true },
    reads: { read: false, why: null },
  },
  {
    what: 'a WhatsApp bridge send to a number or JID',
    declaration: tool('send_message', { recipient: text('Phone number or JID'), message: text() }),
    input: { recipient: '+10000000000', message: 'On my way' },
    reads: { read: true, body: 'message', recipients: [{ field: 'recipient', role: 'to' }] },
  },
  {
    what: 'a Telegram-style send with a numeric chat id and a parse mode',
    declaration: tool('send_message', {
      chat_id: { type: ['integer', 'string'] },
      text: text(),
      parse_mode: text(),
      reply_to_message_id: { type: 'integer' },
    }),
    input: { chat_id: 1234, text: 'Done', parse_mode: 'Markdown', reply_to_message_id: 7 },
    reads: { read: true, body: 'text', others: ['parse_mode', 'reply_to_message_id'] },
  },
  {
    what: 'a Discord-style channel post',
    declaration: tool('send_message', { channelId: text(), content: text() }),
    input: { channelId: '42', content: 'Build is green' },
    reads: { read: true, body: 'content', recipients: [{ field: 'channelId', role: 'to' }] },
  },
  {
    what: 'a Matrix-style room message with a message type',
    declaration: tool('send_room_message', { room_id: text(), body: text(), msgtype: text() }),
    input: { room_id: '!r:example.org', body: 'Hello', msgtype: 'm.text' },
    reads: { read: true, body: 'body', others: ['msgtype'] },
  },
  {
    what: 'a chat post that carries both a text and a markdown text',
    declaration: tool('chat_post_message', { channel: text(), text: text(), markdown_text: text() }),
    input: { channel: 'C1', text: 'a', markdown_text: 'b' },
    reads: { read: false, why: 'several arguments could hold the message: text, markdown_text' },
  },
  {
    what: 'the same chat post with only its text set',
    declaration: tool('chat_post_message', { channel: text(), text: text(), markdown_text: text() }),
    input: { channel: 'C1', text: 'a' },
    reads: { read: true, body: 'text' },
  },
  {
    what: 'an SMS tool whose sender number is no recipient',
    declaration: tool('send_sms', { to: text(), from: text(), body: text() }),
    input: { to: '+10000000001', from: '+10000000002', body: 'Code 1234' },
    reads: { read: true, body: 'body', recipients: [{ field: 'to', role: 'to' }], others: ['from'] },
  },
  {
    what: 'a ticket comment on an issue',
    declaration: tool('create_comment', { issueId: text(), body: text() }),
    input: { issueId: 'ENG-1', body: 'Fixed in the next build' },
    reads: { read: true, body: 'body', recipients: [{ field: 'issueId', role: 'on' }] },
  },
  {
    what: 'a tracker comment keyed by issue key',
    declaration: tool('add_comment', { issue_key: text(), comment: text() }),
    input: { issue_key: 'OPS-9', comment: 'Looking' },
    reads: { read: true, body: 'comment', recipients: [{ field: 'issue_key', role: 'on' }] },
  },
  {
    what: 'a search with a query and a channel the server marks read-only',
    declaration: tool('search_messages', { query: text(), channel: text() }, { readOnly: true }),
    input: { query: 'deploy', channel: 'C1' },
    reads: { read: false, why: null },
  },
  {
    what: 'the same search with no annotations',
    declaration: tool('search_messages', { query: text(), channel: text() }),
    input: { query: 'deploy', channel: 'C1' },
    reads: { read: false, why: null },
  },
  {
    what: 'an issue create, which says nothing of sending',
    declaration: tool('create_issue', { title: text(), body: text(), team: text() }),
    input: { title: 'Bug', body: 'Steps', team: 'ENG' },
    reads: { read: false, why: null },
  },
  {
    what: 'a mail draft, which only saves',
    declaration: tool('create_draft', MAIL),
    input: { to: ['a@example.com'], subject: 'Hi', body: 'Text' },
    reads: { read: false, why: 'its name and description do not say it sends' },
  },
  {
    what: 'a send with rich blocks beside its text',
    declaration: tool('send_message', { channel: text(), text: text(), blocks: { type: 'array' } }),
    input: { channel: 'C1', text: 'a', blocks: [{ type: 'section' }] },
    reads: { read: false, why: 'the argument blocks holds more than plain values' },
  },
  {
    what: 'a send with no argument for whom',
    declaration: tool('send_message', { text: text() }),
    input: { text: 'a' },
    reads: { read: false, why: 'no argument names who receives it' },
  },
  {
    what: 'a mail send that sets only HTML',
    declaration: tool('send_email', { to: text(), subject: text(), html: text() }),
    input: { to: 'a@example.com', subject: 'Hi', html: '<p>a</p>' },
    reads: { read: false, why: 'no argument holds the message' },
  },
  {
    what: 'a tool that says it sends only in its description, with a message argument its schema describes',
    declaration: tool(
      'whatsapp',
      { jid: text(), q: text('The text to send') },
      { description: 'Send a WhatsApp message' },
    ),
    input: { jid: '10000000000@s.whatsapp.net', q: 'Hi' },
    reads: { read: true, body: 'q', recipients: [{ field: 'jid', role: 'to' }] },
  },
  {
    what: 'a send Seti never saw listed, read from the call alone',
    declaration: tool('send_message', null),
    input: { chat_id: 1234, text: 'Hi' },
    reads: { read: true, body: 'text', recipients: [{ field: 'chat_id', role: 'to' }], max: null },
  },
  {
    what: 'a push notification with a title and a user',
    declaration: tool('notify', { user_id: text(), title: text(), message: text() }),
    input: { user_id: 'U1', title: 'Deploy', message: 'Done' },
    reads: { read: true, body: 'message', subject: 'title', recipients: [{ field: 'user_id', role: 'to' }] },
  },
]

describe('reading a call of an unknown server as a message', () => {
  it.each(ROWS)('$what', ({ declaration, input, reads }) => {
    expect(readSend(declaration, input)).toMatchObject(reads)
  })

  it('takes the limit its schema sets on the message', () => {
    const declaration = tool('send_sms', { to: text(), body: { type: 'string', maxLength: 160 } })
    expect(readSend(declaration, { to: '+10000000001', body: 'a' })).toMatchObject({ read: true, max: 160 })
  })

  it('counts invitees, participants, members, attendees and an audience as recipients', () => {
    for (const key of ['invitees', 'participants', 'members', 'attendees', 'audience']) {
      const declaration = tool('send_message', { [key]: list(), text: text() })
      expect(readSend(declaration, { [key]: ['a@example.com'], text: 'Hi' })).toMatchObject({
        read: true,
        recipients: [{ field: key, role: 'to' }],
      })
    }
  })

  it('never reads an empty message as one', () => {
    expect(readSend(tool('send_message', null), { channel: 'C1', text: '  ' })).toMatchObject({ read: false })
  })
})

describe('a tool that declares a send, for the sends mark on its rules', () => {
  it.each([
    ['a send whose schema has a message and a recipient', tool('send_message', { to: text(), text: text() }), true],
    ['a send Seti has no schema for', tool('send_sms', null), true],
    ['a send no probe or listing named', tool('send_sms', null, { seen: false }), false],
    ['a send whose schema has no recipient', tool('send_message', { text: text() }), false],
    ['a read-only search', tool('search_messages', null, { readOnly: true }), false],
    ['a draft', tool('create_draft', MAIL), false],
    ['an issue create', tool('create_issue', { title: text(), body: text() }), false],
  ])('%s', (_what, declaration, sends) => {
    expect(declaresSend(declaration)).toBe(sends)
  })
})
