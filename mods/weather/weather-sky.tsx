import type {
  ModGeoPoint,
  ModSky,
  ModSkyDay,
  ModSkyLayerProps,
  ModSkyReport,
  ModSkyTodayProps,
  UiModApi,
} from '@seti/mod-api'
import { useMemo } from 'react'
import { WeatherSky } from './WeatherSky'
import { WeatherToday } from './WeatherToday'
import { conditionIcon } from './icons'
import { parseLocation } from './location'
import type { WeatherReport } from './report.js'
import type { WeatherScene } from './scene'
import { forecastsOf, type Forecasts, useWeather } from './useWeather'
import { clearness, type TemperatureUnit, veiling, type WeatherField, weatherField, weatherText } from './weather'

/** The mod's settings as the band reads them. */
export interface BandSettings {
  /** Draws the weather and looks it up. */
  weather: boolean
  units: TemperatureUnit
  /** Where the sun and weather are, or null for the time zone's city. */
  location: ModGeoPoint | null
}

/** Daylight alone until the settings load, so a band with the weather off never looks it up. */
const LOADING: BandSettings = { weather: false, units: 'C', location: null }

export function bandSettings(values: Record<string, unknown> | null): BandSettings {
  if (values === null) {
    return LOADING
  }
  return {
    weather: values.weather === true,
    units: values.units === 'Fahrenheit' ? 'F' : 'C',
    location: typeof values.location === 'string' ? parseLocation(values.location) : null,
  }
}

const SOURCE = 'Open-Meteo'
const clearSky = () => 1
const unveiled = () => 0

interface Reading {
  state: ModSkyReport['state']
  report: WeatherReport | null
  field: WeatherField | null
  settings: BandSettings
}

/** The weather in words, and how much it clouds the stars and veils the sun along the day. */
function reportOf(state: ModSkyReport['state'], field: WeatherField | null, units: TemperatureUnit): ModSkyReport {
  if (field === null) {
    return { state, words: null, icon: null, source: SOURCE, clearness: clearSky, veiling: unveiled }
  }
  return {
    state: 'ready',
    words: weatherText(field.current, units),
    icon: conditionIcon(field.current),
    source: SOURCE,
    clearness: (offset) => clearness(field.at(offset)),
    veiling: (offset) => veiling(field.at(offset)),
  }
}

/** The weather over the band's day: the forecast spread from midnight to midnight. */
function readingOf(api: UiModApi, forecasts: Forecasts) {
  return function useReading(day: ModSkyDay): Reading {
    const values = api.useSettings()
    const settings = useMemo(() => bandSettings(values), [values])
    const { state, report } = useWeather(forecasts, day.location, day.now, settings.weather)
    const field = useMemo(
      () => (report === null ? null : weatherField(report, day.start, day.end)),
      [report, day.start, day.end],
    )
    return { state, report, field, settings }
  }
}

/** The weather drawn into Seti's daylight band, and its reading in words. */
export function weatherSky(api: UiModApi): ModSky {
  const useReading = readingOf(api, forecastsOf(api))

  function useReport(day: ModSkyDay): ModSkyReport {
    const { state, field, settings } = useReading(day)
    return useMemo(() => reportOf(state, field, settings.units), [state, field, settings.units])
  }

  function WeatherLayer({ day, plot, altitude, darkness, noon, stars, reducedMotion }: ModSkyLayerProps) {
    const { field } = useReading(day)
    const scene = useMemo<WeatherScene | null>(
      () =>
        field === null
          ? null
          : {
              width: plot.width,
              height: plot.height,
              horizon: plot.horizon,
              day: { left: plot.x(0), right: plot.x(1) },
              field,
              altitude,
              darkness,
              noon,
              stars,
              reducedMotion,
            },
      [field, plot, altitude, darkness, noon, stars, reducedMotion],
    )
    return scene === null ? null : <WeatherSky scene={scene} />
  }

  function Today({ day, part, Fact }: ModSkyTodayProps) {
    const { report, settings } = useReading(day)
    return report === null ? null : (
      <WeatherToday report={report} now={day.now} units={settings.units} part={part} Fact={Fact} />
    )
  }

  return {
    id: 'weather',
    Layer: WeatherLayer,
    Today,
    settings: ['weather', 'units'],
    useReport,
    useLocation: () => {
      const values = api.useSettings()
      return useMemo(() => bandSettings(values).location, [values])
    },
  }
}
