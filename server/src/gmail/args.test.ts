import { describe, expect, it } from 'vitest'
import { replyArgs } from './args.js'
import { MESSAGE_ID, THREAD_ID } from './test-google.js'

describe('replyArgs', () => {
  it('reads a reply with its defaults', () => {
    expect(replyArgs('reply', { messageId: MESSAGE_ID, body: 'Hi', cc: [] })).toEqual({
      tool: 'reply',
      messageId: MESSAGE_ID,
      threadId: null,
      to: [],
      cc: [],
      bcc: [],
      body: 'Hi',
      htmlBody: null,
      attachments: [],
      includeSignature: false,
      replyAll: false,
      subject: null,
    })
  })

  it('reads a send_message that names a thread or a message, with its subject', () => {
    const args = replyArgs('send_message', {
      replyThreadId: THREAD_ID,
      to: ['ada@example.org'],
      subject: 'S',
      body: 'B',
    })
    expect(args).toMatchObject({ tool: 'send_message', messageId: null, threadId: THREAD_ID, subject: 'S' })
    expect(replyArgs('send_message', { replyToMessageId: MESSAGE_ID, to: ['ada@example.org'] })?.messageId).toBe(
      MESSAGE_ID,
    )
  })

  it('leaves alone what Seti does not compose', () => {
    expect(replyArgs('send_message', { to: ['ada@example.org'], subject: 'New thread' })).toBeNull()
    expect(replyArgs('send_message', { replyThreadId: THREAD_ID, draftId: 'r-1' })).toBeNull()
    expect(replyArgs('forward', { messageId: MESSAGE_ID })).toBeNull()
    expect(replyArgs('reply', { messageId: '../profile' })).toBeNull()
    expect(replyArgs('reply', { body: 'no id' })).toBeNull()
    expect(replyArgs('reply', { messageId: MESSAGE_ID, attachments: [{ filename: 'no content' }] })).toBeNull()
  })
})
