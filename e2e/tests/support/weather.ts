import type { APIRequestContext, Page } from '@playwright/test'
import { appHeader } from './frame.js'
import { setModEnabled } from './mods.js'

/** The fields of the weather mod's forecast that the band reads. */
interface Sample {
  at: string
  condition: string
  label: string
  temperature: number
  cloud_cover: number
  precipitation: number
  wind_speed: number
  wind_direction: number
  visibility: number | null
  is_day: boolean
}

export const NOW = new Date('2026-06-21T14:30:00+02:00')

function sample(at: number, overrides: Partial<Sample> = {}): Sample {
  return {
    at: new Date(at).toISOString(),
    condition: 'rain',
    label: 'Light rain',
    temperature: 13.6,
    cloud_cover: 96,
    precipitation: 0.8,
    wind_speed: 14,
    wind_direction: 250,
    visibility: 9000,
    is_day: true,
    ...overrides,
  }
}

const REPORT = {
  lat: 52.5,
  lon: 13.4,
  current: sample(NOW.getTime()),
  hours: Array.from({ length: 48 }, (_, index) => sample(NOW.getTime() + (index - 24) * 3_600_000)),
}

/** A clear day on the hour in Berlin, overcast for the local `hours` it lists. */
export function overcastAt(hours: readonly number[]) {
  const midnight = Date.parse('2026-06-21T00:00:00+02:00')
  const clear = { condition: 'clear', label: 'Clear', cloud_cover: 0, precipitation: 0 }
  const overcast = { condition: 'cloudy', label: 'Overcast', cloud_cover: 100, precipitation: 0 }
  return {
    ...REPORT,
    current: sample(NOW.getTime(), clear),
    hours: Array.from({ length: 48 }, (_, hour) =>
      sample(midnight + (hour - 12) * 3_600_000, hours.includes(hour - 12) ? overcast : clear),
    ),
  }
}

/** Answers the band's forecast polls with light rain or `report`, and lists the queries they sent. */
export async function mockWeather(page: Page, report: object = REPORT): Promise<string[]> {
  const asked: string[] = []
  await page.route(/\/api\/mods\/weather\/forecast\?/, async (route) => {
    asked.push(new URL(route.request().url()).search)
    await route.fulfill({ json: { data: report, meta: {} } })
  })
  return asked
}

/** The daylight band in the app header. */
export const band = (page: Page) => appHeader(page).getByRole('img', { name: /^Daylight/ })

/** Turns the weather mod back on with its default settings, so the next test starts clean. */
export async function resetWeatherMod(request: APIRequestContext): Promise<void> {
  await setModEnabled(request, 'weather', true)
  await request.patch('/api/mods/weather', { data: { settings: { weather: false, units: 'Celsius', location: '' } } })
}

/** Turns the weather lookups on, which a new install leaves off. */
export async function weatherOn(request: APIRequestContext): Promise<void> {
  await request.patch('/api/mods/weather', { data: { settings: { weather: true } } })
}
