import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTION_MS, holdToasts, settleToast, toast, TOAST_MS, toastNotices } from '@/lib/toast'

const shown = () => toastNotices.get()
const titleOf = (title: unknown) => (typeof title === 'string' ? title : '')

beforeEach(() => {
  vi.useFakeTimers()
  toast.dismiss()
})

afterEach(() => {
  toast.dismiss()
  vi.useRealTimers()
})

describe('toast', () => {
  it('lets a success or info notice go by itself and keeps a failure until dismissed', () => {
    toast.success('Saved')
    toast.error('Could not save', { duration: 1000 })
    vi.advanceTimersByTime(TOAST_MS + 500)
    expect(shown().map((notice) => titleOf(notice.title))).toEqual(['Could not save'])
  })

  it('gives a notice that carries an action longer, and keeps one raised to stay', () => {
    toast('Archived', { action: { label: 'Undo', onClick: () => undefined } })
    toast('A new version of Seti is ready', { duration: Number.POSITIVE_INFINITY })
    vi.advanceTimersByTime(TOAST_MS + 500)
    expect(shown()).toHaveLength(2)
    vi.advanceTimersByTime(ACTION_MS)
    expect(shown().map((notice) => titleOf(notice.title))).toEqual(['A new version of Seti is ready'])
  })

  it('holds the time while the user is on the stack and gives it back after', () => {
    let on = true
    holdToasts(() => on)
    toast.success('Saved')
    vi.advanceTimersByTime(TOAST_MS * 2)
    expect(shown()).toHaveLength(1)
    on = false
    vi.advanceTimersByTime(TOAST_MS - 500)
    expect(shown()).toHaveLength(1)
    vi.advanceTimersByTime(1000)
    expect(shown()).toHaveLength(0)
    holdToasts(null)
  })

  it('collapses repeats of one kind about one agent into one notice with a count', () => {
    toast('First line', { label: 'Finished', taskId: 't1', actions: [] })
    toast('Second line', { label: 'Finished', taskId: 't1', actions: [] })
    toast('Other agent', { label: 'Finished', taskId: 't2', actions: [] })
    expect(shown().map((notice) => [notice.title, notice.count])).toEqual([
      ['Second line', 2],
      ['Other agent', 1],
    ])
  })

  it('replaces a notice raised again with the same id, keeping its age and count', () => {
    toast.error('One', { id: 'x' })
    const at = shown()[0]?.at
    vi.advanceTimersByTime(5000)
    toast.error('Two', { id: 'x' })
    expect(shown().map((notice) => [notice.title, notice.at, notice.count])).toEqual([['Two', at, 1]])
  })

  it('runs the dismiss callback when dismissed, not when settled by its action', () => {
    const onDismiss = vi.fn()
    toast.error('A', { id: 'a', onDismiss })
    toast.error('B', { id: 'b', onDismiss })
    settleToast('a')
    expect(onDismiss).not.toHaveBeenCalled()
    toast.dismiss('b')
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(shown()).toHaveLength(0)
  })
})
