import type { ModSky, ModSkyReport } from '@seti/mod-api'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { DaylightBand } from './DaylightBand'
import { SkyBand } from './SkyBand'
import { skyOf } from './model'
import { SkyReadingProvider } from './reading'
import { ReadingContext } from './reading-context'
import { skyEntries, useSkyEntry } from './sky-entries'

const disposers: (() => void)[] = []
const NOW = Date.parse('2026-06-21T12:30:00Z')
const SKY = skyOf(Date.parse('2026-06-20T22:00:00Z'), Date.parse('2026-06-21T22:00:00Z'), { lat: 52.52, lon: 13.4 })

afterEach(() => {
  disposers.splice(0).forEach((dispose) => {
    dispose()
  })
})

function reportOf(report: Partial<ModSkyReport>): ModSkyReport {
  return { state: 'ready', words: null, icon: null, source: null, clearness: () => 1, veiling: () => 0, ...report }
}

const skyMod = (report: Partial<ModSkyReport>): ModSky => ({
  id: 'weather',
  Layer: () => null,
  useReport: () => reportOf(report),
  useLocation: () => null,
})

/** The band with a sky mod's reading as the provider hands it down. */
function bandWith(report: ModSkyReport | null): string {
  return renderToStaticMarkup(
    <ReadingContext value={{ now: NOW, sky: SKY, report, Layer: null }}>
      <DaylightBand />
    </ReadingContext>,
  )
}

const labelOf = (html: string) => /aria-label="([^"]*)"/.exec(html)?.[1] ?? ''

function FirstSky() {
  return <i data-first={useSkyEntry()?.key ?? 'none'} />
}

describe('the daylight band', () => {
  it('keeps the classic gap while no sky mod is on, and draws the day in the sky bar regardless', () => {
    expect(renderToStaticMarkup(<SkyBand />)).toContain('data-slot="header-gap"')
    const html = renderToStaticMarkup(
      <SkyReadingProvider>
        <DaylightBand />
      </SkyReadingProvider>,
    )
    expect(html).toContain('data-weather="absent"')
    expect(labelOf(html)).toMatch(/^Daylight, .+\. (Sunrise .+, sunset .+|The sun does not (rise|set) today)$/)
  })

  it("names the sky mod's words in its label once its reading is ready", () => {
    const html = bandWith(reportOf({ words: 'Rain, 7 C' }))
    expect(html).toContain('data-weather="ready"')
    expect(labelOf(html)).toMatch(/^Daylight, .+\. Sunrise .+, sunset .+\. Rain, 7 C$/)
  })

  it('leaves the words out while the mod is off, loading or has no reading', () => {
    for (const state of ['off', 'loading', 'none'] as const) {
      const html = bandWith(reportOf({ state, words: 'x' }))
      expect(html).toContain(`data-weather="${state}"`)
      expect(labelOf(html)).not.toContain('x')
    }
  })

  it('draws in the classic header while a sky mod is on, and lets only the first one draw', () => {
    disposers.push(skyEntries.register({ key: 'weather.weather', mod: 'weather', name: 'Weather', sky: skyMod({}) }))
    disposers.push(skyEntries.register({ key: 'other.sky', mod: 'other', name: 'Other', sky: skyMod({}) }))
    expect(renderToStaticMarkup(<SkyBand />)).not.toContain('header-gap')
    expect(renderToStaticMarkup(<FirstSky />)).toContain('data-first="weather.weather"')
  })
})
