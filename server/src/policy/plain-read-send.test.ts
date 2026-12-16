import { describe, expect, it } from 'vitest'
import { plainReadSend } from './plain-read-send.js'
import { readSend, type ReadMessage, type ToolDeclaration } from './send-reading.js'

const bare = (name: string): ToolDeclaration => ({
  name,
  description: '',
  readOnly: null,
  schema: null,
  seen: false,
})

function read(tool: string, input: Record<string, unknown>): ReadMessage {
  const reading = readSend(bare(tool.split('__').at(-1) ?? ''), input)
  if (!reading.read) {
    throw new Error(`not read: ${String(reading.why)}`)
  }
  return reading
}

const ZERO_WIDTH = String.fromCodePoint(0x200b)
const RIGHT_TO_LEFT = String.fromCodePoint(0x202e)

const words = (tool: string, input: Record<string, unknown>) => plainReadSend(tool, input, read(tool, input))

describe('a call read as a message, in plain words', () => {
  it('names the recipient and the server, quotes the message, and offers it to edit', () => {
    const input = { chat_id: 1234, text: 'Build is green', parse_mode: 'Markdown' }
    expect(words('mcp__team_chat__send_message', input)).toEqual({
      actions: [{ text: 'Send message to 1234 in Team chat', title: null, quoted: false }],
      note: null,
      format: 'parse_mode: "Markdown"',
      warn: false,
      quick: false,
      message: 'Build is green',
      sends: true,
      edit: { field: 'text', max: 100_000, broadcasts: false, subject: null, html: null, simplifies: false },
      email: null,
      others: 0,
      steps: null,
      accounted: true,
      reading: 'Read as a message to 1234; Seti does not know this server',
    })
  })

  it('shows a send with a subject to addresses as an email, its HTML written again from an edit', () => {
    const input = { to: 'a@example.com, b@example.com', subject: 'Notes', body: 'See below', html: '<p>See below</p>' }
    expect(words('mcp__mailbox__send_email', input)).toMatchObject({
      actions: [{ text: 'Send email to a@example.com, b@example.com in Mailbox' }],
      email: { to: ['a@example.com', 'b@example.com'], cc: [], bcc: [], subject: 'Notes' },
      edit: { field: 'body', subject: 'subject', html: 'html', simplifies: true },
    })
  })

  it('keeps a title as a fact when the send goes to no address', () => {
    const plain = words('mcp__pager__notify', { user_id: 'U1', title: 'Deploy', message: 'Done' })
    expect(plain).toMatchObject({ email: null, note: 'title: "Deploy"', edit: { subject: null } })
  })

  it('says a comment goes on what it names, and counts the other recipients', () => {
    expect(words('mcp__tracker__create_comment', { issue_id: 'ENG-1', body: 'Fixed' }).reading).toBe(
      'Read as a message on ENG-1; Seti does not know this server',
    )
    const many = words('mcp__sms__send_sms', { to: ['+10000000001', '+10000000002', '+10000000003'], body: 'Hi' })
    expect(many.actions[0]?.text).toBe('Send sms to +10000000001 and 2 others in Sms')
  })

  it('removes hidden characters from the recipient and the message and says so in the warning tone', () => {
    const plain = words('mcp__chat__send_message', { channel: `ops${ZERO_WIDTH}`, text: `Hi${RIGHT_TO_LEFT}there` })
    expect(plain).toMatchObject({ warn: true, note: 'Hidden characters removed here', message: 'Hithere' })
    expect(plain.actions[0]?.text).toBe('Send message to ops in Chat')
  })
})
