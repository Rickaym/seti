import { defineMod, type UiModApi } from '@seti/mod-api'
import { forgetLegacyWeather, legacyWeatherOff } from './preview'
import manifest from './seti-mod.json' with { type: 'json' }
import { weatherSky } from './weather-sky'

/** Moves the Weather choice this browser kept to the server once, then forgets it. */
async function moveLegacyChoice(api: UiModApi): Promise<void> {
  if (legacyWeatherOff()) {
    await api.saveSettings({ weather: false })
  }
  forgetLegacyWeather()
}

/** The weather where the user is, drawn into Seti's daylight band. */
export const weatherUi = defineMod({
  manifest,
  ui: (api) => {
    api.registerSky(weatherSky(api))
    void moveLegacyChoice(api).catch(() => undefined)
  },
})
