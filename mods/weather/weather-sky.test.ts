import { describe, expect, it } from 'vitest'
import { weatherState } from './useWeather'
import { previewReport } from './weather'
import { bandSettings } from './weather-sky'

describe('the weather in the band', () => {
  it('reads its settings, with daylight alone until they load', () => {
    expect(bandSettings(null)).toEqual({ weather: false, units: 'C', location: null })
    expect(bandSettings({ weather: true, units: 'Fahrenheit', location: '40.42, -3.7' })).toEqual({
      weather: true,
      units: 'F',
      location: { lat: 40.42, lon: -3.7 },
    })
    expect(bandSettings({ weather: true, units: 'Celsius', location: 'nowhere' }).location).toBeNull()
  })

  it('tells loading from no forecast and from a report', () => {
    expect(weatherState(undefined, null)).toEqual({ state: 'loading', report: null })
    expect(weatherState(undefined, 'offline')).toEqual({ state: 'none', report: null })
    expect(weatherState(null, null)).toEqual({ state: 'none', report: null })
    const report = previewReport('rain', Date.parse('2026-06-21T12:00:00Z'))
    expect(weatherState(report, 'later poll failed')).toEqual({ state: 'ready', report })
  })
})
