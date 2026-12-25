import type { RuntimeEvent } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { TEXT_KEPT } from './excerpt.js'
import {
  forgetGmailReads,
  newestInThread,
  noteGmailReads,
  seenAttachmentMessage,
  seenMessage,
  TEXT_BUDGET,
} from './reads.js'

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

  it("keeps the start of each message's text, redacted and cut, by body priority over the snippet", () => {
    const secret = `password: ${'k'.repeat(TEXT_KEPT - 10)}horse-battery-staple`
    const thread = {
      messages: [
        { id: 'm1', subject: 'Plan', sender: 'bo@example.com', plaintextBody: `Line one\n${'x'.repeat(TEXT_KEPT)}` },
        { id: 'm2', subject: 'Plan', sender: 'cy@example.com', snippet: 'Tom &amp; Ann&#39;s list' },
        { id: 'm3', subject: 'Plan', sender: 'di@example.com', body: 'Intro <b>bold</b> text', snippet: 'Preheader' },
        { id: 'm4', subject: 'Plan', sender: 'ed@example.com', body: 'Body wins', plaintextBody: 'Plain wins' },
        { id: 'm5', subject: 'Plan', sender: 'fa@example.com', plaintextBody: secret },
        { id: 'm6', subject: 'Plan', sender: 'gu@example.com', plaintextBody: 'Hi\u200B there' },
      ],
    }
    noteGmailReads('t4', [started('e', 'get_thread'), ended('e', JSON.stringify(thread))])
    const excerpt = (id: string) => seenMessage('t4', 'gmail', id)?.excerpt
    expect(excerpt('m1')?.text).toHaveLength(TEXT_KEPT)
    expect(excerpt('m1')).toMatchObject({ cut: true })
    expect(excerpt('m1')?.text.startsWith('Line one\n')).toBe(true)
    expect(excerpt('m2')).toEqual({ text: "Tom & Ann's list", hid: false, cut: false })
    expect(excerpt('m3')?.text).toBe('Intro bold text')
    expect(excerpt('m4')?.text).toBe('Plain wins')
    expect(excerpt('m5')?.text).not.toContain('kkkk')
    expect(excerpt('m6')).toEqual({ text: 'Hi there', hid: true, cut: false })
  })

  it('keeps at most its text budget of message text a turn, dropping the oldest messages first', () => {
    const count = Math.ceil(TEXT_BUDGET / TEXT_KEPT) + 5
    const messages = Array.from({ length: count }, (_, i) => ({
      id: `b${String(i)}`,
      subject: 'Plan',
      from: 'bo@example.com',
      plaintextBody: 'z'.repeat(TEXT_KEPT),
    }))
    noteGmailReads('t6', [started('g', 'get_thread'), ended('g', JSON.stringify({ messages }))])
    const kept = messages.filter((one) => seenMessage('t6', 'gmail', one.id) !== null)
    expect(kept.length * TEXT_KEPT).toBeLessThanOrEqual(TEXT_BUDGET)
    expect(seenMessage('t6', 'gmail', 'b0')).toBeNull()
    expect(seenMessage('t6', 'gmail', `b${String(count - 1)}`)).not.toBeNull()
    forgetGmailReads('t6')
  })

  it("finds a thread's newest message by date, and forgets a task's reads on demand", () => {
    const thread = {
      id: 'th1',
      messages: [
        { id: 'th1', subject: 'Plan', from: 'bo@example.com', date: 'Mon, 1 Dec 2026 09:00:00 +0000' },
        { id: 'm3', subject: 'Re: Plan', from: 'di@example.com', date: 'Wed, 3 Dec 2026 09:00:00 +0000' },
        { id: 'm2', subject: 'Re: Plan', from: 'cy@example.com', date: 'Tue, 2 Dec 2026 09:00:00 +0000' },
      ],
    }
    noteGmailReads('t5', [started('f', 'get_thread'), ended('f', JSON.stringify(thread))])
    expect(newestInThread('t5', 'gmail', 'th1')?.from).toBe('di@example.com')
    expect(newestInThread('t5', 'other', 'th1')).toBeNull()
    forgetGmailReads('t5')
    expect(newestInThread('t5', 'gmail', 'th1')).toBeNull()
  })

  it('keeps search previews for replies but requires opening a message to fetch attachments', () => {
    const message = { id: 'm1', subject: 'Report' }
    const search = JSON.stringify({ threads: [{ messages: [message] }] })
    const task = 'attachment-search'
    noteGmailReads(task, [started('a', 'search_threads'), ended('a', search)])
    expect(seenMessage(task, 'gmail', 'm1')?.subject).toBe('Report')
    expect(seenAttachmentMessage(task, 'gmail', 'm1')).toBe(false)
    noteGmailReads(task, [
      started('b', 'get_message'),
      ended('b', JSON.stringify(message)),
      started('c', 'search_threads'),
      ended('c', search),
    ])
    expect(seenAttachmentMessage(task, 'gmail', 'm1')).toBe(true)
    expect(seenAttachmentMessage(task, 'other', 'm1')).toBe(false)
    expect(seenAttachmentMessage('other', 'gmail', 'm1')).toBe(false)
    noteGmailReads(task, [{ type: 'turn.ended' } as RuntimeEvent])
    expect(seenAttachmentMessage(task, 'gmail', 'm1')).toBe(false)
  })

  it('allows only messages returned in a successful thread read', () => {
    const task = 'attachment-thread'
    const result = JSON.stringify({ id: 'm1', subject: 'Report', messages: [{ id: 'm2', sender: 'bo@example.com' }] })
    noteGmailReads(task, [started('a', 'get_thread'), { ...ended('a', result), status: 'error' } as RuntimeEvent])
    expect(seenAttachmentMessage(task, 'gmail', 'm2')).toBe(false)
    noteGmailReads(task, [started('b', 'get_thread'), ended('b', result)])
    expect(seenAttachmentMessage(task, 'gmail', 'm1')).toBe(false)
    expect(seenAttachmentMessage(task, 'gmail', 'm2')).toBe(true)
    forgetGmailReads(task)
    expect(seenAttachmentMessage(task, 'gmail', 'm2')).toBe(false)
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
