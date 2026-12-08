import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HOLD_MS, holdHandlers } from '@/lib/touch-hold'

const touch = { pointerType: 'touch', clientX: 10, clientY: 10 }

function click() {
  const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() }
  return event
}

describe('holdHandlers', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens after a finger rests on the control, and swallows the tap that ends the press', () => {
    const onHold = vi.fn()
    const hold = holdHandlers(onHold)
    hold.onPointerDown(touch)
    vi.advanceTimersByTime(HOLD_MS)
    hold.onPointerUp()
    expect(onHold).toHaveBeenCalledOnce()
    const ending = click()
    hold.onClickCapture(ending)
    expect(ending.preventDefault).toHaveBeenCalled()
    expect(ending.stopPropagation).toHaveBeenCalled()
    const next = click()
    hold.onClickCapture(next)
    expect(next.preventDefault).not.toHaveBeenCalled()
  })

  it('keeps the hint open when the finger lifts, and leaves a mouse leaving alone', () => {
    const hold = holdHandlers(vi.fn())
    const lift = { ...touch, ...click() }
    hold.onPointerLeave(lift)
    expect(lift.preventDefault).toHaveBeenCalled()
    const away = { ...touch, pointerType: 'mouse', ...click() }
    hold.onPointerLeave(away)
    expect(away.preventDefault).not.toHaveBeenCalled()
  })

  it('leaves a quick tap, a drag and a mouse press alone', () => {
    const onHold = vi.fn()
    const hold = holdHandlers(onHold)
    hold.onPointerDown(touch)
    vi.advanceTimersByTime(HOLD_MS - 50)
    hold.onPointerUp()
    hold.onPointerDown(touch)
    hold.onPointerMove({ ...touch, clientY: 40 })
    hold.onPointerDown({ ...touch, pointerType: 'mouse' })
    vi.advanceTimersByTime(HOLD_MS * 2)
    expect(onHold).not.toHaveBeenCalled()
    const tap = click()
    hold.onClickCapture(tap)
    expect(tap.preventDefault).not.toHaveBeenCalled()
  })

  it("opens at the browser's own long press and keeps its menu shut", () => {
    const onHold = vi.fn()
    const hold = holdHandlers(onHold)
    hold.onPointerDown(touch)
    const menu = click()
    hold.onContextMenu(menu)
    expect(onHold).toHaveBeenCalledOnce()
    expect(menu.preventDefault).toHaveBeenCalled()
    vi.advanceTimersByTime(HOLD_MS)
    expect(onHold).toHaveBeenCalledOnce()
  })

  it('lets a right-click menu open with a mouse', () => {
    const hold = holdHandlers(vi.fn())
    hold.onPointerDown({ ...touch, pointerType: 'mouse' })
    const menu = click()
    hold.onContextMenu(menu)
    expect(menu.preventDefault).not.toHaveBeenCalled()
  })
})
