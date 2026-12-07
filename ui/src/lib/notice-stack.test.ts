import type { Question } from '@seti/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { entryLine, phoneSplit, type StackItem } from '@/lib/notice-stack'
import { toast, toastNotices } from '@/lib/toast'

const asks = (agent: string, prompt: string): StackItem => ({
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
})
