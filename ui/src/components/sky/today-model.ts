import { type Daylight, daylight } from './daylight'
import { nextSunEvent, type Sky, type SunEvent } from './model'
import type { MoonState } from './moon'

const MINUTE = 60_000

/** The next sunrise or sunset: later today, or tomorrow's sunrise once the sun has set. */
export function upcomingSunEvent(sky: Sky, now: number): SunEvent | null {
  const today = nextSunEvent(sky.day, now)
  if (today !== null) {
    return today
  }
  const sunrise = daylight(sky.end, sky.end + (sky.end - sky.start), sky.location).sunrise
  return sunrise === null ? null : { kind: 'sunrise', at: sunrise }
}

/** How long the sun is up, such as "7 h 56", or the polar day or night in words. */
export function dayLength(day: Daylight): string {
  if (day.sunrise === null || day.sunset === null) {
    return day.polar === 'day' ? '24 h' : 'None'
  }
  const minutes = Math.round((day.sunset - day.sunrise) / MINUTE)
  const rest = minutes % 60
  return `${String(Math.floor(minutes / 60))} h ${rest < 10 ? '0' : ''}${String(rest)}`
}

const PHASES = [
  'New moon',
  'Waxing crescent',
  'First quarter',
  'Waxing gibbous',
  'Full moon',
  'Waning gibbous',
  'Last quarter',
  'Waning crescent',
] as const

/** The moon's phase in words with how much of it is lit, such as "Waning gibbous, 78%". */
export function moonWords(moon: Pick<MoonState, 'phase' | 'lit'>): string {
  const name = PHASES[Math.round(moon.phase * 8) % 8] ?? 'New moon'
  return `${name}, ${String(Math.round(moon.lit * 100))}%`
}
