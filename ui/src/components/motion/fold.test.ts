import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CALM_EASE, UNFOLD_MS } from '@/lib/motion'
import { foldFrames, glideFold, type FoldingElement } from './fold'

/** An element whose glide finishes when the test says, as a browser's would. */
function fakeElement() {
  const animations: { keyframes: Keyframe[]; options: KeyframeAnimationOptions; cancelled: boolean }[] = []
  let finish: (() => void) | null = null
  const styles = new Map<string, string>()
  const element: FoldingElement = {
    offsetHeight: 120,
    style: {
      setProperty: (name: string, value: string | null) => {
        styles.set(name, value ?? '')
      },
      removeProperty: (name: string) => {
        styles.delete(name)
        return ''
      },
    },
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

const motion = (reduced: boolean) => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) })
}

beforeEach(() => {
  motion(false)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('foldFrames', () => {
  it('fades and drops the padding only on the side with no height', () => {
    expect(foldFrames(0, 80)).toEqual([
      { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 },
      { height: '80px' },
    ])
    expect(foldFrames(32, 80)).toEqual([{ height: '32px' }, { height: '80px' }])
  })
})

describe('glideFold', () => {
  it('glides with the shared timing, clipped, and lets go of the clip once done', () => {
    const { element, animations, styles, finish } = fakeElement()
    const done = vi.fn()
    glideFold(element, { from: 40, to: 120 }, done)
    expect(animations[0]?.options).toEqual({ duration: UNFOLD_MS, easing: CALM_EASE, fill: 'none' })
    expect(styles.get('overflow')).toBe('clip')
    expect(done).not.toHaveBeenCalled()
    finish()
    expect(done).toHaveBeenCalledOnce()
    expect(styles.has('overflow')).toBe(false)
  })

  it('holds the last frame of a kept glide until its owner stops it', () => {
    const { element, animations, styles, finish } = fakeElement()
    const stop = glideFold(element, { from: 120, to: 40, keep: true }, vi.fn())
    finish()
    expect(animations[0]?.options.fill).toBe('forwards')
    expect(animations[0]?.cancelled).toBe(false)
    stop()
    expect(animations[0]?.cancelled).toBe(true)
    expect(styles.has('overflow')).toBe(false)
  })

  it('never runs done for a glide stopped early', () => {
    const { element, finish } = fakeElement()
    const done = vi.fn()
    glideFold(element, { from: 0, to: 120 }, done)()
    finish()
    expect(done).not.toHaveBeenCalled()
  })

  it('moves at once with reduced motion or nothing to glide', () => {
    const { element, animations } = fakeElement()
    const done = vi.fn()
    glideFold(element, { from: 60, to: 60 }, done)
    motion(true)
    glideFold(element, { from: 0, to: 120 }, done)
    expect(animations).toHaveLength(0)
    expect(done).toHaveBeenCalledTimes(2)
  })
})
