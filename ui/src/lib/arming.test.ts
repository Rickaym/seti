import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ARM_MS, createArming } from '@/lib/arming'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the arming gate of a notification', () => {
  it('ignores a click that lands before the notification stood still long enough', () => {
    const arming = createArming()
    const allow = vi.fn()
    arming.guard(allow)()
    vi.advanceTimersByTime(ARM_MS - 1)
    arming.guard(allow)()
    expect(allow).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    arming.guard(allow)()
    expect(allow).toHaveBeenCalledTimes(1)
  })

  it('waits again after the stack shifted, so a button never slides under a click', () => {
    const arming = createArming()
    const allow = vi.fn()
    vi.advanceTimersByTime(ARM_MS * 2)
    expect(arming.armed()).toBe(true)
    arming.shift()
    arming.guard(allow)()
    expect(arming.armed()).toBe(false)
    vi.advanceTimersByTime(ARM_MS)
    arming.guard(allow)()
    expect(allow).toHaveBeenCalledTimes(1)
  })
})
