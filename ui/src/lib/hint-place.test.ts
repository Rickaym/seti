import { describe, expect, it } from 'vitest'
import { placeHint } from '@/lib/hint-place'

const view = { width: 400, height: 800 }
const bubble = { width: 120, height: 30 }

describe('placeHint', () => {
  it('centres the bubble under its control', () => {
    expect(placeHint('bottom', { left: 140, top: 100, width: 120, height: 40 }, bubble, view)).toEqual({
      side: 'bottom',
      left: 140,
      top: 146,
    })
  })

  it('flips to the other side when the preferred one has no room, and stays inside the edges', () => {
    const place = placeHint('bottom', { left: 0, top: 760, width: 20, height: 30 }, bubble, view)
    expect(place.side).toBe('top')
    expect(place.left).toBe(8)
    expect(place.top).toBe(760 - 6 - 30)
  })
})
