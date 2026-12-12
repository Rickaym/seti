import type { ModSkyPlot, ModSkyStar } from '@seti/mod-api'
import { type Daylight, daylight, type SkyStop } from './daylight'
import { type ArcFrame, altitudeAt, arcY, peakAltitude, starField, starlight, type SunSample, sunPath } from './sky'
import { ALTITUDE, type GeoPoint, solarNoon, sunAltitude } from './solar'
import { type ZoneLocation, zoneLocation } from './zone-location'

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const STEPS = 144
const FRAME: ArcFrame = { top: 0.14, horizon: 0.66, bottom: 0.96 }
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

/** The band's plot, with the day offset at a pixel: the inverse of `x`, held to the day's ends. */
export interface Plot extends ModSkyPlot {
  offset: (x: number) => number
}

/** Pixels kept clear of the day's path at each end of the band, for what sits over it. */
export interface PlotInset {
  left: number
  right: number
}

const NO_INSET: PlotInset = { left: 0, right: 0 }

/** Where the day stands: night, the hour before sunrise, day, or the hour after sunset. */
export type SkyPhase = 'night' | 'dawn' | 'day' | 'dusk'

const clamp = (value: number) => Math.max(0, Math.min(1, value))

/** The local time in 12-hour form, such as "2:42 PM", whatever the browser's locale prefers. */
export function clock(at: number): string {
  const time = new Date(at)
  const hours = time.getHours()
  const minutes = String(time.getMinutes()).padStart(2, '0')
  return `${String(hours % 12 === 0 ? 12 : hours % 12)}:${minutes} ${hours < 12 ? 'AM' : 'PM'}`
}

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

/**
 * The pixel plot of a band `width` by `height` for the sky's arc. The day runs between the
 * insets, so the sun's path stays clear of what is laid over the band's ends.
 */
export function plotOf(sky: Sky, width: number, height: number, inset: PlotInset = NO_INSET): Plot {
  const day = Math.max(1, width - inset.left - inset.right)
  return {
    width,
    height,
    x: (at: number) => inset.left + at * day,
    offset: (x: number) => clamp((x - inset.left) / day),
    y: (altitude: number) => arcY(altitude, sky.peak, FRAME) * height,
    horizon: Math.round(FRAME.horizon * height) + 0.5,
  }
}

/** The sky's colours across the band, each at its time of day; past the day's ends they hold. */
export function skyGradient(stops: readonly SkyStop[], plot: Plot | null = null): string {
  const at = (offset: number) => (plot === null || plot.width === 0 ? offset : plot.x(offset) / plot.width)
  const parts = stops.map((stop) => `var(--daylight-${stop.sky}) ${(at(stop.offset) * 100).toFixed(2)}%`)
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

/** The sun's colour by altitude, greyed toward the clouds as much as they veil it. */
export function sunColor(altitude: number, veil: number): string {
  const warmth = Math.round(clamp(altitude / 20) * 100)
  const sun = `color-mix(in oklch, var(--daylight-sun) ${String(warmth)}%, var(--daylight-sun-low))`
  const clear = Math.round(100 - veil * 55)
  return veil > 0 ? `color-mix(in oklab, ${sun} ${String(clear)}%, var(--weather-cloud-shade))` : sun
}

/**
 * Stars across the whole band, dimmed by twilight and by however clear the sky is at the time of
 * day under them, so they still fill the ends past the day's path.
 */
export function visibleStars(sky: Sky, plot: Plot, clearness: ((offset: number) => number) | null): ModSkyStar[] {
  return STARS.flatMap((star) => {
    const x = star.x * plot.width
    const at = plot.offset(x)
    const clear = clearness === null ? 1 : clearness(at)
    const opacity = starlight(altitudeAt(sky.path, at)) * star.weight * clear
    return opacity < 0.05 ? [] : [{ x, y: plot.horizon - star.lift * (plot.horizon - 3), opacity, weight: star.weight }]
  })
}

/** The sun's altitude and the darkness for stars at a day offset, as a sky mod's layer reads them. */
export const sunAlong = (sky: Sky) => ({
  altitude: (offset: number) => altitudeAt(sky.path, offset),
  darkness: (offset: number) => starlight(altitudeAt(sky.path, offset)),
})
