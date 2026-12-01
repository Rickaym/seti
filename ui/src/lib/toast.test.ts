import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pauseToasts, settleToast, toast, TOAST_MS, toastNotices } from '@/lib/toast'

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

  it('keeps a notice that carries an action until it is used or dismissed', () => {
    toast('Archived', { action: { label: 'Undo', onClick: () => undefined } })
    vi.advanceTimersByTime(TOAST_MS * 3)
    expect(shown()).toHaveLength(1)
  })

  it('holds the time while paused and gives it back after', () => {
    toast.success('Saved')
    pauseToasts(true)
    vi.advanceTimersByTime(TOAST_MS * 2)
    expect(shown()).toHaveLength(1)
    pauseToasts(false)
    vi.advanceTimersByTime(TOAST_MS + 500)
    expect(shown()).toHaveLength(0)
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
