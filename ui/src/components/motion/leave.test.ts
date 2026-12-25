import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXIT_MS, HOLD_MS, runArrive, runLeave, type Fold, type LeavingElement } from './leave'

const FOLD: Fold = { axis: 'height', margins: { start: '12px', end: '0px' }, gap: { start: '0px', end: '-8px' } }

/** An element whose fold animation finishes when the test says, as a browser's would. */
function fakeElement() {
  const animations: { keyframes: Keyframe[]; options: KeyframeAnimationOptions; cancelled: boolean }[] = []
  let finish: (() => void) | null = null
  const styles = new Map<string, string>()
  const element: LeavingElement = {
    style: {
      setProperty: (name: string, value: string | null) => {
        styles.set(name, value ?? '')
      },
      removeProperty: (name: string) => {
        styles.delete(name)
        return ''
      },
    },
    getBoundingClientRect: () => ({ height: 180, width: 240 }),
    animate: (keyframes, options) => {
      const record = { keyframes, options, cancelled: false }
      animations.push(record)
      const animation: Pick<Animation, 'cancel' | 'onfinish'> = {
        onfinish: null,
        cancel: () => {
          record.cancelled = true
        },
      }
      finish = () => {
        animation.onfinish?.call(animation as Animation, new Event('finish') as AnimationPlaybackEvent)
      }
      return animation
    },
  }
  return { element, animations, styles, finish: () => finish?.() }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('runLeave', () => {
  it('stays until the hold and the fold have both ended, then is done once', () => {
    const { element, animations, styles, finish } = fakeElement()
    const done = vi.fn()
    runLeave(element, { reduced: false, hold: true, fold: () => FOLD }, done)
    vi.advanceTimersByTime(HOLD_MS - 1)
    expect(animations).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(animations[0]?.options.duration).toBe(EXIT_MS)
    expect(animations[0]?.keyframes).toEqual([
      { height: '180px', marginTop: '12px', marginBottom: '0px', opacity: 1 },
      { height: '0px', marginTop: '0px', marginBottom: '-8px', opacity: 0 },
    ])
    expect(styles.get('overflow')).toBe('hidden')
    expect(done).not.toHaveBeenCalled()
    finish()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('folds at once with no outcome to show', () => {
    const { element, animations } = fakeElement()
    runLeave(element, { reduced: false, hold: false, fold: () => FOLD }, () => undefined)
    expect(animations).toHaveLength(1)
  })

  it('is done at once, with no timer or animation, under reduced motion', () => {
    const { element, animations } = fakeElement()
    const done = vi.fn()
    runLeave(element, { reduced: true, hold: true, fold: () => FOLD }, done)
    expect(done).toHaveBeenCalledTimes(1)
    expect(animations).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves no timer behind and never finishes when stopped during the hold', () => {
    const { element, animations } = fakeElement()
    const done = vi.fn()
    const stop = runLeave(element, { reduced: false, hold: true, fold: () => FOLD }, done)
    stop()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(HOLD_MS * 2)
    expect(animations).toHaveLength(0)
    expect(done).not.toHaveBeenCalled()
  })

  it('cancels the fold and puts the element back when stopped mid-fold', () => {
    const { element, animations, styles, finish } = fakeElement()
    const done = vi.fn()
    const stop = runLeave(element, { reduced: false, hold: false, fold: () => FOLD }, done)
    stop()
    finish()
    expect(animations[0]?.cancelled).toBe(true)
    expect(styles.has('overflow')).toBe(false)
    expect(done).not.toHaveBeenCalled()
  })
})

describe('runArrive', () => {
  it('unfolds a new item from nothing to its size, then lets go of it', () => {
    const { element, animations, styles, finish } = fakeElement()
    runArrive(element, FOLD)
    expect(animations[0]?.keyframes).toEqual([
      { height: '0px', marginTop: '0px', marginBottom: '-8px', opacity: 0 },
      { height: '180px', marginTop: '12px', marginBottom: '0px', opacity: 1 },
    ])
    expect(animations[0]?.options.fill).toBe('none')
    finish()
    expect(styles.has('overflow')).toBe(false)
  })

  it('folds by width, with side margins, in a row of items side by side', () => {
    const { element, animations } = fakeElement()
    const row: Fold = { axis: 'width', margins: { start: '0px', end: '0px' }, gap: { start: '0px', end: '-8px' } }
    runLeave(element, { reduced: false, hold: false, fold: () => row }, () => undefined)
    expect(animations[0]?.keyframes).toEqual([
      { width: '240px', marginLeft: '0px', marginRight: '0px', opacity: 1 },
      { width: '0px', marginLeft: '0px', marginRight: '-8px', opacity: 0 },
    ])
  })
})
