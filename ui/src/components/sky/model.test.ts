import { describe, expect, it } from 'vitest'
import { nextSunEvent, phaseOf, plotOf, skyOf, sunAlong, visibleStars } from './model'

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

  it('gives the next sunrise or sunset left in the day, and none after sunset', () => {
    const { sunrise, sunset } = sky.day
    expect(nextSunEvent(sky.day, at('2026-06-21T01:00:00Z'))).toEqual({ kind: 'sunrise', at: sunrise })
    expect(nextSunEvent(sky.day, at('2026-06-21T10:00:00Z'))).toEqual({ kind: 'sunset', at: sunset })
    expect(nextSunEvent(sky.day, at('2026-06-21T21:00:00Z'))).toBeNull()
  })

  it('says the sun neither rises nor sets in a polar day', () => {
    const polar = skyOf(START, END, { lat: 78.2, lon: 15.6 })
    expect(polar.day.polar).toBe('day')
    expect(nextSunEvent(polar.day, START + HOUR)).toBeNull()
  })

  it('puts the sun high at noon and low at midnight on the plot', () => {
    const plot = plotOf(sky, 640, 40)
    const { altitude, darkness } = sunAlong(sky)
    expect(plot.y(altitude(sky.noon))).toBeLessThan(plot.horizon)
    expect(plot.y(altitude(0))).toBeGreaterThan(plot.horizon)
    expect(darkness(sky.noon)).toBe(0)
    expect(darkness(0.05)).toBeGreaterThan(0)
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
