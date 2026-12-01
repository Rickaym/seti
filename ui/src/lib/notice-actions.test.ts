import { describe, expect, it } from 'vitest'
import { arms, noticeActions, toastActions } from '@/lib/notice-actions'

describe('noticeActions', () => {
  it('gives a failed turn Open and Retry, and a failure that cannot be sent again Open only', () => {
    expect(noticeActions({ kind: 'failed', status: 'error' })).toEqual(['open', 'retry'])
    expect(noticeActions({ kind: 'failed', status: 'interrupted' })).toEqual(['open', 'retry'])
    expect(noticeActions({ kind: 'failed', status: 'idle' })).toEqual(['open'])
  })

  it('gives a finished turn Open and a new build Reload', () => {
    expect(noticeActions({ kind: 'finished' })).toEqual(['open'])
    expect(noticeActions({ kind: 'update' })).toEqual(['reload'])
  })

  it('arms only buttons that act; Open and Reload act at once', () => {
    expect(arms('retry')).toBe(true)
    expect(arms('open')).toBe(false)
    expect(arms('reload')).toBe(false)
  })

  it('wires each button to the handler given and leaves out one without a handler', () => {
    const open = () => undefined
    const actions = toastActions({ kind: 'failed', status: 'error' }, { open })
    expect(actions.map((action) => [action.label, action.arms])).toEqual([['Open', false]])
    expect(actions[0]?.onClick).toBe(open)
  })
})
