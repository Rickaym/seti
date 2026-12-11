import { describe, expect, it } from 'vitest'
import { skyOf } from './model'
import { dayLength, moonWords, upcomingSunEvent } from './today-model'

const HOUR = 3_600_000
const START = Date.parse('2026-06-20T22:00:00Z')
const END = START + 24 * HOUR

describe('Today', () => {
  const sky = skyOf(START, END, { lat: 52.52, lon: 13.4 })

  it("names the sunset ahead, then tomorrow's sunrise once the sun has set", () => {
    expect(upcomingSunEvent(sky, START + 12 * HOUR)).toEqual({ kind: 'sunset', at: sky.day.sunset })
    const late = upcomingSunEvent(sky, END - HOUR)
    expect(late?.kind).toBe('sunrise')
    expect(late?.at ?? 0).toBeGreaterThan(END)
    expect(late?.at ?? Infinity).toBeLessThan(END + 12 * HOUR)
  })

  it('gives the length of daylight in hours and minutes, and polar days in words', () => {
    expect(dayLength(sky.day)).toMatch(/^16 h 5\d$/)
    expect(dayLength({ ...sky.day, sunrise: 0, sunset: 7 * HOUR + 5 * 60_000 })).toBe('7 h 05')
    expect(dayLength({ ...sky.day, sunrise: null, sunset: null, polar: 'day' })).toBe('24 h')
    expect(dayLength({ ...sky.day, sunrise: null, sunset: null, polar: 'night' })).toBe('None')
  })

  it('names the moon by its phase and how much of it is lit', () => {
    expect(moonWords({ phase: 0, lit: 0 })).toBe('New moon, 0%')
    expect(moonWords({ phase: 0.5, lit: 1 })).toBe('Full moon, 100%')
    expect(moonWords({ phase: 0.62, lit: 0.78 })).toBe('Waning gibbous, 78%')
    expect(moonWords({ phase: 0.98, lit: 0.01 })).toBe('New moon, 1%')
  })
})
