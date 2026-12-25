import { afterEach, expect, it, vi } from 'vitest'
import { observeCard } from './observe-card'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('counts only a focused, visible card once, even with late observer callbacks', () => {
  const seen = vi.fn()
  const observe = vi.fn()
  let report: (ratio: number) => void = (_ratio: number) => {
    throw new Error('No observer')
  }
  class Observer {
    observe = observe
    disconnect = vi.fn()
    constructor(callback: (entries: { isIntersecting: boolean; intersectionRatio: number }[]) => void) {
      report = (ratio) => {
        callback([{ isIntersecting: true, intersectionRatio: ratio }])
      }
    }
  }
  const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden', hasFocus: vi.fn().mockReturnValue(false) })
  const win = new EventTarget()
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', win)
  vi.stubGlobal('IntersectionObserver', Observer)
  const stop = observeCard({} as Element, seen)
  doc.visibilityState = 'visible'
  doc.dispatchEvent(new Event('visibilitychange'))
  expect(observe).not.toHaveBeenCalled()
  doc.hasFocus.mockReturnValue(true)
  win.dispatchEvent(new Event('focus'))
  expect(observe).toHaveBeenCalledOnce()
  report(0.1)
  doc.hasFocus.mockReturnValue(false)
  win.dispatchEvent(new Event('blur'))
  report(1)
  expect(seen).not.toHaveBeenCalled()
  doc.hasFocus.mockReturnValue(true)
  win.dispatchEvent(new Event('focus'))
  report(0.5)
  stop()
  report(1)
  expect(seen).toHaveBeenCalledOnce()
})
