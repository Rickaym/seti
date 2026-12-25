import { afterEach, describe, expect, it, vi } from 'vitest'
import { CALM_EASE, QUICK_MS } from '@/lib/motion'
import { POP_FRAMES, popValue } from './pop'

const motion = (reduced: boolean) => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) })
}

const recorder = () => {
  const calls: { keyframes: Keyframe[]; options: KeyframeAnimationOptions }[] = []
  return {
    calls,
    element: {
      animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
        calls.push({ keyframes, options })
      },
    },
  }
}

describe('popValue', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('pops a changed count by opacity and transform alone, quickly, on the calm ease', () => {
    motion(false)
    const { calls, element } = recorder()
    popValue(element)
    expect(calls).toEqual([{ keyframes: POP_FRAMES, options: { duration: QUICK_MS, easing: CALM_EASE } }])
    const moved = new Set(POP_FRAMES.flatMap((frame) => Object.keys(frame)))
    expect(moved).toEqual(new Set(['opacity', 'transform']))
  })

  it('leaves the count still under reduced motion', () => {
    motion(true)
    const { calls, element } = recorder()
    popValue(element)
    expect(calls).toEqual([])
  })

  it('does nothing without an element or one that cannot animate', () => {
    motion(false)
    expect(() => {
      popValue(null)
      popValue({})
    }).not.toThrow()
  })
})
