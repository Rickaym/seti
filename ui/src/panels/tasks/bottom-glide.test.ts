import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bottomGlide, GLIDE_MS, type Frames, type GlideScroller } from './bottom-glide'

/** Frames the test steps through by hand, at the times it names. */
function handFrames() {
  let time = 0
  let next: ((now: number) => void) | null = null
  const frames: Frames = {
    now: () => time,
    request: (step) => {
      next = step
      return 1
    },
    cancel: () => {
      next = null
    },
  }
  const advance = (ms: number) => {
    time += ms
    const step = next
    next = null
    step?.(time)
  }
  return { frames, advance, pending: () => next !== null }
}

/** A scroller that clamps like a browser's, `height` tall with a view of 800. */
function scroller(height: number, top: number): GlideScroller & { scrollHeight: number } {
  let scrollTop = top
  return {
    scrollHeight: height,
    clientHeight: 800,
    get scrollTop() {
      return scrollTop
    },
    set scrollTop(value: number) {
      scrollTop = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight))
    },
  }
}

let reduced = false

beforeEach(() => {
  reduced = false
  vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('bottomGlide', () => {
  it('glides down to the newest line within its time, never past it', () => {
    const el = scroller(2000, 1000)
    const { frames, advance, pending } = handFrames()
    bottomGlide(
      () => el,
      () => true,
      frames,
    ).toBottom()
    expect(el.scrollTop).toBe(1000)
    advance(GLIDE_MS / 4)
    expect(el.scrollTop).toBeGreaterThan(1000)
    expect(el.scrollTop).toBeLessThan(1200)
    advance(GLIDE_MS)
    expect(el.scrollTop).toBe(1200)
    expect(pending()).toBe(false)
  })

  it('never moves up when its first frame carries a time from before it began', () => {
    const el = scroller(2000, 1000)
    const { frames, advance } = handFrames()
    bottomGlide(
      () => el,
      () => true,
      frames,
    ).toBottom()
    advance(-4)
    expect(el.scrollTop).toBe(1000)
    advance(4 + GLIDE_MS)
    expect(el.scrollTop).toBe(1200)
  })

  it('follows rows that keep arriving while it glides', () => {
    const el = scroller(2000, 1000)
    const { frames, advance } = handFrames()
    bottomGlide(
      () => el,
      () => true,
      frames,
    ).toBottom()
    advance(GLIDE_MS / 2)
    el.scrollHeight = 2100
    advance(GLIDE_MS)
    expect(el.scrollTop).toBe(1300)
  })

  it('says whether a glide is under way, so growth can follow it or land at once', () => {
    const el = scroller(2000, 1000)
    const { frames, advance } = handFrames()
    const glide = bottomGlide(
      () => el,
      () => true,
      frames,
    )
    expect(glide.gliding()).toBe(false)
    glide.toBottom()
    expect(glide.gliding()).toBe(true)
    advance(GLIDE_MS)
    expect(glide.gliding()).toBe(false)
  })

  it('moves at once past a screen and a half, and with reduced motion', () => {
    const far = scroller(5000, 0)
    bottomGlide(
      () => far,
      () => true,
      handFrames().frames,
    ).toBottom()
    expect(far.scrollTop).toBe(4200)
    reduced = true
    const near = scroller(2000, 1000)
    bottomGlide(
      () => near,
      () => true,
      handFrames().frames,
    ).toBottom()
    expect(near.scrollTop).toBe(1200)
  })

  it('stops the moment the reader scrolls away', () => {
    const el = scroller(2000, 1000)
    const { frames, advance, pending } = handFrames()
    let sticks = true
    bottomGlide(
      () => el,
      () => sticks,
      frames,
    ).toBottom()
    advance(16)
    const at = el.scrollTop
    sticks = false
    advance(16)
    expect(el.scrollTop).toBe(at)
    expect(pending()).toBe(false)
  })
})
