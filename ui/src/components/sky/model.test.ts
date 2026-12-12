import { describe, expect, it } from 'vitest'
import { clock, phaseOf, plotOf, skyGradient, skyOf, sunAlong, visibleStars } from './model'

const HOUR = 3_600_000
const START = Date.parse('2026-06-20T22:00:00Z')
const END = START + 24 * HOUR
const BERLIN = { lat: 52.52, lon: 13.4 }
const at = (utc: string) => Date.parse(utc)

describe('the sky of a day', () => {
  const sky = skyOf(START, END, BERLIN)

  it('stands at the chosen point, or at the time zone city when none is chosen', () => {
    expect(sky.location).toMatchObject({ ...BERLIN, basis: 'Location' })
    const zoned = skyOf(START, END, null, 'Asia/Tokyo')
    expect(zoned.location.lat).toBeCloseTo(35.7, 0)
    expect(zoned.location.basis).not.toBe('Location')
  })

  it('names night, dawn, day and dusk by the sun and the side of noon', () => {
    expect(phaseOf(sky, at('2026-06-20T23:30:00Z'))).toBe('night')
    expect(phaseOf(sky, at('2026-06-21T02:30:00Z'))).toBe('dawn')
    expect(phaseOf(sky, at('2026-06-21T11:00:00Z'))).toBe('day')
    expect(phaseOf(sky, at('2026-06-21T19:45:00Z'))).toBe('dusk')
  })

  it('says the sun neither rises nor sets in a polar day', () => {
    const polar = skyOf(START, END, { lat: 78.2, lon: 15.6 })
    expect(polar.day.polar).toBe('day')
    expect(polar.day.sunrise).toBeNull()
    expect(polar.day.sunset).toBeNull()
  })

  it('puts the sun high at noon and low at midnight on the plot', () => {
    const plot = plotOf(sky, 640, 40)
    const { altitude, darkness } = sunAlong(sky)
    expect(plot.y(altitude(sky.noon))).toBeLessThan(plot.horizon)
    expect(plot.y(altitude(0))).toBeGreaterThan(plot.horizon)
    expect(darkness(sky.noon)).toBe(0)
    expect(darkness(0.05)).toBeGreaterThan(0)
  })

  it('keeps the day between the insets while the stars and the sky colours fill the width', () => {
    const plot = plotOf(sky, 1000, 47, { left: 200, right: 300 })
    expect(plot.x(0)).toBe(200)
    expect(plot.x(1)).toBe(700)
    expect(plot.offset(450)).toBeCloseTo(0.5)
    expect(plot.offset(50)).toBe(0)
    expect(plot.offset(950)).toBe(1)
    const xs = visibleStars(sky, plot, null).map((star) => star.x)
    expect(Math.min(...xs)).toBeLessThan(200)
    expect(Math.max(...xs)).toBeGreaterThan(700)
    expect(skyGradient([{ offset: 0, sky: 'night' }], plot)).toContain('var(--daylight-night) 20.00%')
  })

  it('dims the stars as much as the sky mod says the sky is clouded', () => {
    const plot = plotOf(sky, 640, 40)
    const clear = visibleStars(sky, plot, null)
    expect(clear.length).toBeGreaterThan(0)
    expect(visibleStars(sky, plot, () => 0)).toEqual([])
    const half = visibleStars(sky, plot, () => 0.5)
    expect(half.length).toBeLessThanOrEqual(clear.length)
  })
})

describe('the clock', () => {
  const local = (hour: number, minute: number) => new Date(2026, 5, 21, hour, minute).getTime()

  it('reads in 12-hour form with no leading zero, midnight and noon as 12', () => {
    expect(clock(local(14, 42))).toBe('2:42 PM')
    expect(clock(local(9, 5))).toBe('9:05 AM')
    expect(clock(local(0, 7))).toBe('12:07 AM')
    expect(clock(local(12, 0))).toBe('12:00 PM')
    expect(clock(local(23, 59))).toBe('11:59 PM')
  })
})
