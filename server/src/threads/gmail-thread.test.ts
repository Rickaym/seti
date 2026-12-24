import { describe, expect, it } from 'vitest'
import { newWords, threadMessages } from './gmail-thread.js'
import { gmailMessage, gmailThread, ownMessage } from './test-gmail-kit.js'

describe('reading a get_thread answer', () => {
  it('reads a plain-text reply: sender, display name, labels, time, subject and only the new words', () => {
    const reply = gmailMessage()
    expect(threadMessages(gmailThread('19ae4c0f00000000', [reply]))).toEqual([
      {
        id: reply.id,
        from: 'dana@example.com',
        from_name: 'Dana Smith',
        labels: ['UNREAD', 'IMPORTANT', 'CATEGORY_PERSONAL', 'INBOX'],
        at: Number(reply.internalDate),
        auto: false,
        text: 'Thursday works.',
        subject: 'Re: Planning',
      },
    ])
  })

  it("reads the agent's own send with its SENT label", () => {
    const [own] = threadMessages(gmailThread('19ae4c0f00000000', [ownMessage()]))
    expect(own).toMatchObject({ from: 'ops@example.org', from_name: 'Ops Desk', labels: ['SENT'] })
  })

  it('takes the date when there is no internal date, and no name the answer does not give', () => {
    const [message] = threadMessages({
      messages: [gmailMessage({ internalDate: undefined, date: '2026-12-03T18:03:41Z', addressDisplayNames: [] })],
    })
    expect(message).toMatchObject({ at: Date.parse('2026-12-03T18:03:41Z'), from_name: null })
  })

  it('marks bounces and no-reply senders as automatic', () => {
    const auto = (sender: string) => threadMessages({ messages: [gmailMessage({ sender })] })[0]?.auto
    expect(auto('mailer-daemon@googlemail.com')).toBe(true)
    expect(auto('no-reply@example.com')).toBe(true)
    expect(auto('dana@example.com')).toBe(false)
  })

  it('skips entries without a Gmail id and answers that list no messages', () => {
    expect(threadMessages({ messages: [{ id: 'not an id' }, 'text'] })).toEqual([])
    expect(threadMessages('Thread not found')).toEqual([])
    expect(threadMessages(null)).toEqual([])
  })
})

describe("a reply's own words", () => {
  it('keeps a reply its own lines, without quoted ones or the mail it answers', () => {
    expect(newWords('Sounds good\r\n> earlier\r\nThanks\r\n-----Original Message-----\r\nFrom: x')).toBe(
      'Sounds good\nThanks',
    )
  })

  it('stops at an attribution line Gmail wrapped in two', () => {
    const body =
      'Yes, go ahead.\n\nOn Thu, Dec 3, 2026 at 6:02 PM A Rather Long Sender Name <\nops@example.org> wrote:\n> Go?'
    expect(newWords(body)).toBe('Yes, go ahead.')
  })

  it('keeps a line that only starts with On', () => {
    expect(newWords('On Friday I am out.\nThanks')).toBe('On Friday I am out.\nThanks')
  })
})
