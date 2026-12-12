import type { WeatherReport, WeatherSample } from './report.js'
import type { TemperatureUnit } from './weather'

const HOUR = 3_600_000
const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const

/** A reading of the hours ahead: now first, then the next full hours. */
export interface HourReading {
  sample: WeatherSample
  now: boolean
}

/** Now and the next `count - 1` full hours of the report. */
export function nextHours(report: WeatherReport, now: number, count: number): HourReading[] {
  const ahead = report.hours
    .filter((sample) => Date.parse(sample.at) > now && Date.parse(sample.at) - now <= (count + 1) * HOUR)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(0, count - 1)
  return [{ sample: report.current, now: true }, ...ahead.map((sample) => ({ sample, now: false }))]
}

/** The local hour in 12-hour form, such as "2 PM", whatever the browser's locale prefers. */
export function hourOf(at: string): string {
  const hour = new Date(at).getHours()
  return `${String(hour % 12 === 0 ? 12 : hour % 12)} ${hour < 12 ? 'AM' : 'PM'}`
}

/** The rounded temperature in the user's unit, such as "7 C". */
export function degrees(sample: WeatherSample, unit: TemperatureUnit): string {
  const value = unit === 'F' ? (sample.temperature * 9) / 5 + 32 : sample.temperature
  return `${String(Math.round(value))} ${unit}`
}

/** "18 km/h from the west", or miles an hour for Fahrenheit. */
export function windText(sample: WeatherSample, unit: TemperatureUnit): string {
  const speed =
    unit === 'F'
      ? `${String(Math.round(sample.wind_speed / 1.609))} mph`
      : `${String(Math.round(sample.wind_speed))} km/h`
  if (sample.wind_speed < 1) {
    return 'Calm'
  }
  const point = POINTS[Math.round((((sample.wind_direction % 360) + 360) % 360) / 45) % 8] ?? 'north'
  return `${speed} from the ${point}`
}
