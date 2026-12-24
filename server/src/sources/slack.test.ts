import { describe, expect, it } from 'vitest'
import { threadParentIn } from './slack.js'
import { threadConcise, threadDetailed } from './test-sources.js'

const messagesOf = (answer: string) => (JSON.parse(answer) as { messages: string }).messages

describe('threadParentIn', () => {
  it("reads a detailed thread's parent: its author without address or id, its time and lines", () => {
    const text = messagesOf(
      threadDetailed({ ts: '1764000000.000100', lines: ['Is the build green?', '', 'Asking for Monday'] }, [
        { ts: '1764000100.000100', lines: ['yes'], from: 'Lee Park' },
      ]),
    )
    expect(threadParentIn(text)).toEqual({
      from: 'Dana Reyes',
      at: '2026-11-24 10:00:00 +03',
      lines: ['Is the build green?', '', 'Asking for Monday'],
    })
  })

  it("reads a concise thread's parent from its bracketed author and its doubly quoted lines", () => {
    expect(threadParentIn(messagesOf(threadConcise(['first line', 'second line'])))).toEqual({
      from: 'Dana Reyes',
      at: null,
      lines: ['first line', 'second line'],
    })
  })

  it('reads one message a channel read or a search kept as its lines alone', () => {
    expect(threadParentIn('> rollout today\n>\n> then the docs')).toEqual({
      from: null,
      at: null,
      lines: ['rollout today', '', 'then the docs'],
    })
    expect(threadParentIn('plain hit text')).toEqual({ from: null, at: null, lines: ['plain hit text'] })
  })
})
