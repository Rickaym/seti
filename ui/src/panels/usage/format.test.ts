import { describe, expect, it } from 'vitest'
import { localHours, shareLabel } from './format'

describe('usage format', () => {
  it('writes shares with a decimal only when small', () => {
    expect(shareLabel(0, 0)).toBe('-')
    expect(shareLabel(1, 40)).toBe('2.5%')
    expect(shareLabel(1, 7)).toBe('14%')
    expect(shareLabel(0, 7)).toBe('0%')
  })

  it('moves UTC hours to the local clock', () => {
    const utc = Array.from({ length: 24 }, (_, hour) => hour)
    expect(localHours(utc, -120)[10]).toBe(8)
    expect(localHours(utc, 300)[0]).toBe(5)
    expect(localHours(utc, 0)).toEqual(utc)
  })
})
