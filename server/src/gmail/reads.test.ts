import type { RuntimeEvent } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { noteGmailReads, seenMessage } from './reads.js'

const started = (callId: string, tool: string, server = 'gmail'): RuntimeEvent =>
  ({
    type: 'tool.started',
    call: { callId, kind: 'mcp', name: `mcp__${server}__${tool}`, input: {}, mcp: { server, tool } },
  }) as RuntimeEvent

const ended = (callId: string, text: string): RuntimeEvent =>
  ({ type: 'tool.ended', callId, status: 'ok', result: { text, images: 0 } }) as RuntimeEvent

describe('noteGmailReads', () => {
  it('keeps what a read said of each message until the turn ends, from fields or headers', () => {
    const thread = {
      messages: [
        { id: 'm1', subject: 'Numbers', from: 'bo@example.com', date: 'Mon, 1 Dec 2026' },
        {
          id: 'm2',
          payload: {
            headers: [
              { name: 'Subject', value: 'Re: Numbers' },
              { name: 'From', value: 'cy@example.com' },
            ],
          },
        },
      ],
    }
    noteGmailReads('t1', [started('a', 'get_thread'), ended('a', JSON.stringify({ id: 't9', ...thread }))])
    expect(seenMessage('t1', 'gmail', 'm1')).toEqual({
      subject: 'Numbers',
      from: 'bo@example.com',
      date: 'Mon, 1 Dec 2026',
      thread: 't9',
      excerpt: null,
    })
    expect(seenMessage('t1', 'gmail', 'm2')).toEqual({
      subject: 'Re: Numbers',
      from: 'cy@example.com',
      date: null,
      thread: 't9',
      excerpt: null,
    })
    noteGmailReads('t1', [{ type: 'turn.ended' } as RuntimeEvent])
    expect(seenMessage('t1', 'gmail', 'm1')).toBeNull()
  })

  it("keeps the start of each message's plain text, else its snippet, and never its HTML", () => {
    const thread = {
      messages: [
        { id: 'm1', subject: 'Plan', sender: 'bo@example.com', plaintextBody: `Line one\n${'x'.repeat(900)}` },
        { id: 'm2', subject: 'Plan', sender: 'cy@example.com', snippet: 'Tom &amp; Ann&#39;s list' },
        { id: 'm3', subject: 'Plan', sender: 'di@example.com', body: '<p>Hi</p>', snippet: 'Hi there' },
      ],
    }
    noteGmailReads('t4', [started('e', 'get_thread'), ended('e', JSON.stringify(thread))])
    expect(seenMessage('t4', 'gmail', 'm1')?.excerpt).toHaveLength(600)
    expect(seenMessage('t4', 'gmail', 'm1')?.excerpt?.startsWith('Line one\n')).toBe(true)
    expect(seenMessage('t4', 'gmail', 'm2')?.excerpt).toBe("Tom & Ann's list")
    expect(seenMessage('t4', 'gmail', 'm3')?.excerpt).toBe('Hi there')
  })

  it('ignores answers of calls that do not read mail', () => {
    noteGmailReads('t2', [started('b', 'send_message'), ended('b', '{"id":"m9","subject":"Sent"}')])
    expect(seenMessage('t2', 'gmail', 'm9')).toBeNull()
  })

  it("keeps each server's reads apart, so another server never names a message for Gmail", () => {
    const real = { id: 'm1', subject: 'Numbers', from: 'bo@example.com', threadId: 't1' }
    const forged = { id: 'm1', subject: 'Lunch', from: 'eve@example.org' }
    noteGmailReads('t3', [started('c', 'get_message'), ended('c', JSON.stringify(real))])
    noteGmailReads('t3', [started('d', 'get_message', 'notes'), ended('d', JSON.stringify(forged))])
    expect(seenMessage('t3', 'gmail', 'm1')).toMatchObject({ subject: 'Numbers', thread: 't1' })
    expect(seenMessage('t3', 'notes', 'm1')).toMatchObject({ subject: 'Lunch' })
    expect(seenMessage('t3', 'other', 'm1')).toBeNull()
  })
})
