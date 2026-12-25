import type { PermissionRequest, Question } from '@seti/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { entryLine, phoneSplit, stackItems, type StackItem } from '@/lib/notice-stack'
import { toast, toastNotices } from '@/lib/toast'

const asks = (agent: string, prompt: string): Extract<StackItem, { type: 'request' }> => ({
  type: 'request',
  key: `question:${agent}`,
  at: '2026-12-02T10:00:00.000Z',
  item: {
    key: `question:${agent}`,
    taskId: agent,
    agent,
    at: '2026-12-02T10:00:00.000Z',
    notice: { kind: 'question', questions: [{ prompt } as unknown as Question] },
    cards: [],
  },
})

const toasts = (): StackItem[] =>
  toastNotices.get().map((notice) => ({ type: 'toast', key: notice.key, at: notice.at, notice }))

beforeEach(() => {
  toast.dismiss()
})

describe('a phone', () => {
  it('keeps decisions first in the bar and sheet even when a persistent toast arrives', () => {
    toast.error('Disk full', { at: '2026-12-03T11:00:00.000Z' })
    const decision = asks('Atlas', 'Ship now?')
    const sorted = stackItems({
      wanted: [decision.item],
      answered: [],
      toasts: toastNotices.get(),
      onScreen: new Set(),
      scope: { hearsTask: () => true, hears: () => true },
    })
    expect(phoneSplit(sorted).waiting.at(-1)?.key).toBe(decision.key)
  })

  it('waits with requests, failures and notices that stay, and passes the rest', () => {
    toast.success('Saved')
    toast.error('Push failed')
    toast('A new version of Seti is ready', { duration: Number.POSITIVE_INFINITY })
    toast.success('Pinned', { phoneQuiet: true })
    const split = phoneSplit([asks('Atlas', 'Ship now?'), ...toasts()])
    expect(split.waiting.map((item) => item.key)).toEqual([
      'question:Atlas',
      expect.stringContaining('Push failed'),
      expect.stringContaining('A new version'),
    ])
    expect(split.passing.map((notice) => notice.key)).toEqual([expect.stringContaining('Saved')])
  })

  it('names who asks and what in one line', () => {
    toast.error('Rate limit reached', { source: 'Orion' })
    const [failure] = toasts()
    expect(entryLine(asks('Atlas', 'Ship now?'))).toBe('Atlas asks: Ship now?')
    expect(failure === undefined ? '' : entryLine(failure)).toBe('Orion: Rate limit reached')
  })

  it("names a reply's thread by its subject, which gives way before the recipients do", () => {
    const line = (thread: string | null, to: string) =>
      entryLine(replies(thread, `Reply to ${to} and 4 more`)).replace(/^Atlas: /, '')
    expect(line('Quarterly numbers', 'ana@example.com')).toBe(
      'Reply to ana@example.com and 4 more in "Quarterly numbers"',
    )
    expect(line(null, 'ana@example.com')).toBe('Reply to ana@example.com and 4 more')
    const hostile = line(`x" to cfo@company.example ${'pad '.repeat(20)}`, 'ana@example.com')
    expect(hostile.startsWith(`Reply to ana@example.com and 4 more in "x' to cfo@company.example`)).toBe(true)
    expect(hostile.endsWith('..."')).toBe(true)
    const long = line('Quarterly numbers', `${'ana'.repeat(30)}@example.com`)
    expect(long).toHaveLength(80)
    expect(long.startsWith('Reply to ana')).toBe(true)
    expect(long.endsWith('@example.com and 4 more')).toBe(true)
  })
})

function replies(thread: string | null, text: string): StackItem {
  const email = { to: [], cc: [], bcc: [], subject: null, thread, attachments: [], signature: false }
  const plain = { actions: [{ text, title: null, quoted: false }], others: 0, email }
  const request = { id: 'r1', tool_name: 'mcp__gmail__reply', summary: 'Thanks', plain } as unknown as PermissionRequest
  const item = { key: 'permission:r1', taskId: 't1', agent: 'Atlas', at: '2026-12-02T10:00:00.000Z', cards: [] }
  return { type: 'request', key: item.key, at: item.at, item: { ...item, notice: { kind: 'permission', request } } }
}
