import type { ModGeoPoint, ModPolled, ModSkyReport, UiModApi } from '@seti/mod-api'
import { useMemo, useSyncExternalStore } from 'react'
import { weatherPreview } from './preview'
import type { WeatherReport } from './report.js'
import { previewReport } from './weather'

const POLL_MS = 10 * 60_000

type Forecast = ModPolled<WeatherReport | null>

/** The forecast poll of a point, shared by every band that shows it. */
export type Forecasts = (point: ModGeoPoint) => Forecast

const IDLE_STATE = { data: undefined, error: null }
const IDLE: Forecast = {
  subscribe: () => () => undefined,
  getSnapshot: () => IDLE_STATE,
  refresh: () => undefined,
}

/** One poll of the mod's forecast route per rounded point. */
export function forecastsOf(api: Pick<UiModApi, 'poll'>): Forecasts {
  const polls = new Map<string, Forecast>()
  return (point) => {
    const path = `/forecast?lat=${point.lat.toFixed(1)}&lon=${point.lon.toFixed(1)}`
    let poll = polls.get(path)
    if (poll === undefined) {
      poll = api.poll<WeatherReport | null>(path, POLL_MS)
      polls.set(path, poll)
    }
    return poll
  }
}

/** The weather at a point, with whether it is off, on its way, missing or there. */
export interface Weather {
  state: ModSkyReport['state']
  report: WeatherReport | null
}

const OFF: Weather = { state: 'off', report: null }

/** Where a forecast poll stands: no answer yet, no forecast, or the report. */
export function weatherState(data: WeatherReport | null | undefined, error: unknown): Weather {
  if (data === undefined && error === null) {
    return { state: 'loading', report: null }
  }
  return data === undefined || data === null ? { state: 'none', report: null } : { state: 'ready', report: data }
}

/** Weather at `point`, a steady preview when one is asked for, or off while the switch is off. */
export function useWeather(forecasts: Forecasts, point: ModGeoPoint, now: number, enabled: boolean): Weather {
  const preview = useMemo(() => weatherPreview(), [])
  const poll = enabled && preview === null ? forecasts(point) : IDLE
  const { data, error } = useSyncExternalStore(poll.subscribe, poll.getSnapshot)
  const previewed = useMemo(() => (preview === null ? null : previewReport(preview, now)), [preview, now])
  const polled = useMemo(() => weatherState(data, error), [data, error])
  if (!enabled) {
    return OFF
  }
  return previewed === null ? polled : { state: 'ready', report: previewed }
}
