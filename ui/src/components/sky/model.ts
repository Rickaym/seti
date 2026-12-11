import type { ModSkyPlot, ModSkyStar } from '@seti/mod-api'
import { type Daylight, daylight, type SkyStop } from './daylight'
import { type ArcFrame, altitudeAt, arcY, peakAltitude, starField, starlight, type SunSample, sunPath } from './sky'
import { ALTITUDE, type GeoPoint, solarNoon, sunAltitude } from './solar'
import { type ZoneLocation, zoneLocation } from './zone-location'

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const STEPS = 144
export const FRAME: ArcFrame = { top: 0.14, horizon: 0.66, bottom: 0.96 }
const STARS = starField(60)

/** Today's sky from midnight to midnight at one place, worked out once per day and place. */
export interface Sky {
  start: number
  end: number
  day: Daylight
  path: SunSample[]
  hours: { hour: number; offset: number }[]
  peak: number
  location: ZoneLocation
  /** Day offset of solar noon. */
  noon: number
}

export type Plot = ModSkyPlot

/** Where the day stands: night, the hour before sunrise, day, or the hour after sunset. */
export type SkyPhase = 'night' | 'dawn' | 'day' | 'dusk'

/** The next time the sun crosses the horizon after now, if it does before the day ends. */
export interface SunEvent {
  kind: 'sunrise' | 'sunset'
  at: number
}

const clamp = (value: number) => Math.max(0, Math.min(1, value))

export const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

function standardOffsetMinutes(year: number): number {
  return Math.min(-new Date(year, 0, 1).getTimezoneOffset(), -new Date(year, 6, 1).getTimezoneOffset())
}

/** The local day around `now`, from its midnight to the next. */
export function dayBounds(now: number): { start: number; end: number } {
  const today = new Date(now)
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime()
  return { start, end }
}

/** The sky of the day from `start` to `end`, at the chosen point or the time zone's city. */
export function skyOf(start: number, end: number, chosen: GeoPoint | null, zone: string = ZONE): Sky {
  const first = new Date(start)
  const location =
    chosen === null ? zoneLocation(zone, standardOffsetMinutes(first.getFullYear())) : { ...chosen, basis: 'Location' }
  const hours = Array.from({ length: 23 }, (_, index) => {
    const hour = index + 1
    const at = new Date(first.getFullYear(), first.getMonth(), first.getDate(), hour).getTime()
    return { hour, offset: (at - start) / (end - start) }
  })
  return {
    start,
    end,
    day: daylight(start, end, location),
    path: sunPath(start, end, location, STEPS),
    hours,
    peak: peakAltitude(location.lat),
    location,
    noon: (solarNoon((start + end) / 2, location) - start) / (end - start),
  }
}

/** The pixel plot of a band `width` by `height` for the sky's arc. */
export const plotOf = (sky: Sky, width: number, height: number): Plot => ({
  width,
  height,
  x: (at: number) => at * width,
  y: (altitude: number) => arcY(altitude, sky.peak, FRAME) * height,
  horizon: Math.round(FRAME.horizon * height) + 0.5,
})

export function skyGradient(stops: readonly SkyStop[]): string {
  const parts = stops.map((stop) => `var(--daylight-${stop.sky}) ${(stop.offset * 100).toFixed(2)}%`)
  return `linear-gradient(in oklab to right, ${parts.join(', ')})`
}

export function sunText(day: Daylight): string {
  if (day.sunrise !== null && day.sunset !== null) {
    return `Sunrise ${clock(day.sunrise)}, sunset ${clock(day.sunset)}`
  }
  return day.polar === 'day' ? 'The sun does not set today' : 'The sun does not rise today'
}

/** The phase of the day at `now`, from the sun's altitude and which side of noon it is. */
export function phaseOf(sky: Sky, now: number): SkyPhase {
  const altitude = sunAltitude(now, sky.location)
  if (altitude >= ALTITUDE.golden) {
    return 'day'
  }
  if (altitude < ALTITUDE.civil) {
    return 'night'
  }
  return (now - sky.start) / (sky.end - sky.start) < sky.noon ? 'dawn' : 'dusk'
}

/** The next sunrise or sunset after `now` within the day, or null when none is left. */
export function nextSunEvent(day: Daylight, now: number): SunEvent | null {
  const events: SunEvent[] = []
  if (day.sunrise !== null) {
    events.push({ kind: 'sunrise', at: day.sunrise })
  }
  if (day.sunset !== null) {
    events.push({ kind: 'sunset', at: day.sunset })
  }
  return events.find((event) => event.at > now) ?? null
}

/** The sun's colour by altitude, greyed toward the clouds as much as they veil it. */
export function sunColor(altitude: number, veil: number): string {
  const warmth = Math.round(clamp(altitude / 20) * 100)
  const sun = `color-mix(in oklch, var(--daylight-sun) ${String(warmth)}%, var(--daylight-sun-low))`
  const clear = Math.round(100 - veil * 55)
  return veil > 0 ? `color-mix(in oklab, ${sun} ${String(clear)}%, var(--weather-cloud-shade))` : sun
}

/** Stars where they stand in the band, dimmed by twilight and by however clear the sky is. */
export function visibleStars(sky: Sky, plot: Plot, clearness: ((offset: number) => number) | null): ModSkyStar[] {
  return STARS.flatMap((star) => {
    const clear = clearness === null ? 1 : clearness(star.x)
    const opacity = starlight(altitudeAt(sky.path, star.x)) * star.weight * clear
    return opacity < 0.05
      ? []
      : [{ x: plot.x(star.x), y: plot.horizon - star.lift * (plot.horizon - 3), opacity, weight: star.weight }]
  })
}

/** The sun's altitude and the darkness for stars at a day offset, as a sky mod's layer reads them. */
export const sunAlong = (sky: Sky) => ({
  altitude: (offset: number) => altitudeAt(sky.path, offset),
  darkness: (offset: number) => starlight(altitudeAt(sky.path, offset)),
})
