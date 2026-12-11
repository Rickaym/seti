import type { ModSky, ModSkyReport } from '@seti/mod-api'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { DaylightBand } from './DaylightBand'
import { SkyBand } from './SkyBand'
import { SkyReadingProvider } from './reading'
import { skyEntries } from './sky-entries'

const disposers: (() => void)[] = []

afterEach(() => {
  disposers.splice(0).forEach((dispose) => {
    dispose()
  })
})

function skyMod(report: Partial<ModSkyReport>, location: ModSky['useLocation'] = () => null): ModSky {
  const full: ModSkyReport = {
    state: 'ready',
    words: null,
    icon: null,
    source: null,
    clearness: () => 1,
    veiling: () => 0,
    ...report,
  }
  return { id: 'weather', Layer: () => null, useReport: () => full, useLocation: location }
}

/** The band as the Calm sky bar draws it, with or without a sky mod. */
function CalmBand() {
  return (
    <SkyReadingProvider>
      <DaylightBand />
    </SkyReadingProvider>
  )
}

const labelOf = (html: string) => /aria-label="([^"]*)"/.exec(html)?.[1] ?? ''

describe('the daylight band', () => {
  it('keeps the classic gap while no sky mod is on, and draws the day in the sky bar regardless', () => {
    expect(renderToStaticMarkup(<SkyBand />)).toContain('data-slot="header-gap"')
    const html = renderToStaticMarkup(<CalmBand />)
    expect(html).toContain('data-weather="absent"')
    expect(labelOf(html)).toMatch(/^Daylight, .+\. (Sunrise .+, sunset .+|The sun does not (rise|set) today)$/)
  })

  it("names the sky mod's words in its label once its reading is ready", () => {
    disposers.push(
      skyEntries.register({
        key: 'weather.weather',
        mod: 'weather',
        name: 'Weather',
        sky: skyMod({ words: 'Rain, 7 C' }),
      }),
    )
    const html = renderToStaticMarkup(<SkyBand />)
    expect(html).not.toContain('header-gap')
    expect(html).toContain('data-weather="ready"')
    expect(labelOf(html)).toMatch(/\. Rain, 7 C$/)
  })

  it('leaves the words out while the mod is off, loading or has no reading', () => {
    for (const state of ['off', 'loading', 'none'] as const) {
      const dispose = skyEntries.register({
        key: 'weather.weather',
        mod: 'weather',
        name: 'Weather',
        sky: skyMod({ state, words: 'x' }),
      })
      const html = renderToStaticMarkup(<CalmBand />)
      expect(html).toContain(`data-weather="${state}"`)
      expect(labelOf(html)).not.toContain('x')
      dispose()
    }
  })

  it('takes its place from the sky mod, and lets only the first sky mod draw', () => {
    const north = skyMod({ words: 'Snow, -20 C' }, () => ({ lat: 78.2, lon: 15.6 }))
    disposers.push(skyEntries.register({ key: 'weather.weather', mod: 'weather', name: 'Weather', sky: north }))
    disposers.push(
      skyEntries.register({ key: 'other.sky', mod: 'other', name: 'Other', sky: skyMod({ words: 'Clear, 30 C' }) }),
    )
    const label = labelOf(renderToStaticMarkup(<CalmBand />))
    expect(label).toContain('Snow, -20 C')
    expect(label).toMatch(/The sun does not (rise|set) today/)
  })
})
