import { describe, expect, it } from 'vitest'
import { threadMessageIn } from './slack.js'
import { threadConcise, threadDetailed } from './test-sources.js'

const messagesOf = (answer: string) => (JSON.parse(answer) as { messages: string }).messages
const PARENT = { ts: '1764000000.000100', lines: ['Is the build green?', '', 'Asking for Monday'] }

describe('threadMessageIn', () => {
  it("reads a detailed thread's newest reply, with its author, user id and time", () => {
    const text = messagesOf(
      threadDetailed(PARENT, [
        { ts: '1764000100.000100', lines: ['checking'], from: 'Lee Park' },
        { ts: '1764000200.000100', lines: ['green now', 'shipping'], from: 'Sam Ito' },
      ]),
    )
    expect(threadMessageIn(text)).toEqual({
      kind: 'reply',
      from: 'Sam Ito',
      fromHint: 'Slack user U0DANA0001',
      at: '2026-11-24 10:00:00 +03',
      lines: ['green now', 'shipping'],
    })
  })

  it("reads a detailed thread with no replies as who started it, and its parent's lines", () => {
    expect(threadMessageIn(messagesOf(threadDetailed(PARENT, [])))).toEqual({
      kind: 'start',
      from: 'Dana Reyes',
      fromHint: 'Slack user U0DANA0001',
      at: '2026-11-24 10:00:00 +03',
      lines: ['Is the build green?', '', 'Asking for Monday'],
    })
  })

  it("reads a concise thread's parent from its bracketed author and its doubly quoted lines", () => {
    expect(threadMessageIn(messagesOf(threadConcise(['first line', 'second line'])))).toEqual({
      kind: 'start',
      from: 'Dana Reyes',
      fromHint: 'dana@example.com',
      at: null,
      lines: ['first line', 'second line'],
    })
  })

  it('reads one message a channel read or a search kept as its lines alone', () => {
    expect(threadMessageIn('> rollout today\n>\n> then the docs')).toEqual({
      kind: 'start',
      from: null,
      fromHint: null,
      at: null,
      lines: ['rollout today', '', 'then the docs'],
    })
    expect(threadMessageIn('plain hit text').lines).toEqual(['plain hit text'])
  })
})
