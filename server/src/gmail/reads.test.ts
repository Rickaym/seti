import type { RuntimeEvent } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { noteGmailReads, seenMessage } from './reads.js'

const started = (callId: string, tool: string): RuntimeEvent =>
  ({
    type: 'tool.started',
    call: { callId, kind: 'mcp', name: `mcp__gmail__${tool}`, input: {}, mcp: { server: 'gmail', tool } },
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
    noteGmailReads('t1', [started('a', 'get_thread'), ended('a', JSON.stringify(thread))])
    expect(seenMessage('t1', 'm1')).toEqual({ subject: 'Numbers', from: 'bo@example.com', date: 'Mon, 1 Dec 2026' })
    expect(seenMessage('t1', 'm2')).toEqual({ subject: 'Re: Numbers', from: 'cy@example.com', date: null })
    noteGmailReads('t1', [{ type: 'turn.ended' } as RuntimeEvent])
    expect(seenMessage('t1', 'm1')).toBeNull()
  })

  it('ignores answers of calls that do not read mail', () => {
    noteGmailReads('t2', [started('b', 'send_message'), ended('b', '{"id":"m9","subject":"Sent"}')])
    expect(seenMessage('t2', 'm9')).toBeNull()
  })
})
