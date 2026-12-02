import { describe, expect, it } from 'vitest'
import { newWords, threadMessages } from './gmail-thread.js'

const b64 = (text: string) => Buffer.from(text).toString('base64url')

const apiMessage = (fields: Record<string, unknown> = {}, headers: Record<string, string> = {}) => ({
  id: '18c2f0a1b2c3d4e6',
  threadId: '18c2f0a1b2c3d4e5',
  labelIds: ['INBOX', 'UNREAD'],
  internalDate: '1764680400000',
  payload: {
    mimeType: 'multipart/alternative',
    headers: Object.entries({ From: '"Dana Smith" <dana@example.com>', ...headers }).map(([name, value]) => ({
      name,
      value,
    })),
    parts: [
      { mimeType: 'text/plain', body: { data: b64('Thursday works.\n\nOn Tue, Ricky wrote:\n> Can we meet?') } },
      { mimeType: 'text/html', body: { data: b64('<p>Thursday works.</p>') } },
    ],
  },
  ...fields,
})

describe('reading a get_thread answer', () => {
  it('reads Gmail API messages: sender, labels, time and only the new words', () => {
    expect(threadMessages({ id: '18c2f0a1b2c3d4e5', messages: [apiMessage()] })).toEqual([
      {
        id: '18c2f0a1b2c3d4e6',
        from: 'dana@example.com',
        from_name: 'Dana Smith',
        labels: ['INBOX', 'UNREAD'],
        at: 1764680400000,
        auto: false,
        text: 'Thursday works.',
      },
    ])
  })

  it('reads a thread wrapped in `thread` and messages with plain fields', () => {
    const plain = { id: 'abcdef0123', from: 'sam@example.com', date: 'Tue, 02 Dec 2026 10:00:00 +0000', body: 'Yes' }
    const [message] = threadMessages({ thread: { messages: [plain] } })
    expect(message).toMatchObject({ from: 'sam@example.com', from_name: null, text: 'Yes', labels: [] })
    expect(message?.at).toBe(Date.parse('2026-12-02T10:00:00Z'))
  })

  it('marks out-of-office answers and bounces as automatic', () => {
    const auto = (headers: Record<string, string>) => threadMessages({ messages: [apiMessage({}, headers)] })[0]?.auto
    expect(auto({ 'Auto-Submitted': 'auto-replied' })).toBe(true)
    expect(auto({ 'Auto-Submitted': 'no' })).toBe(false)
    expect(auto({ Precedence: 'bulk' })).toBe(true)
    expect(auto({ From: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>' })).toBe(true)
  })

  it('skips entries without a Gmail id and answers that list no messages', () => {
    expect(threadMessages({ messages: [{ id: 'not an id' }, 'text'] })).toEqual([])
    expect(threadMessages('Thread not found')).toEqual([])
  })

  it('keeps a reply its own lines, without quoted ones or the mail it answers', () => {
    expect(newWords('Sounds good\r\n> earlier\r\nThanks\r\n-----Original Message-----\r\nFrom: x')).toBe(
      'Sounds good\nThanks',
    )
  })
})
