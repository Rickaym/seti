import type { ComponentType, ReactNode } from 'react'
import type { ModIcon } from './ui.js'

/** A place on Earth in degrees, north and east positive. */
export interface ModGeoPoint {
  lat: number
  lon: number
}

/** Pixel positions in the daylight band for a day offset (0 at midnight, 1 at the next one). */
export interface ModSkyPlot {
  width: number
  height: number
  /** The day runs from `x(0)` to `x(1)`, which may sit inside the band's ends. */
  x: (offset: number) => number
  /** The height in the band of a sun altitude in degrees. */
  y: (altitude: number) => number
  /** The horizon line, in pixels from the top. */
  horizon: number
}

/** A star of the band in CSS pixels, with the opacity Seti draws it at now. */
export interface ModSkyStar {
  x: number
  y: number
  opacity: number
  weight: number
}

/** The day the band shows and where, which a sky mod's report and layer read. */
export interface ModSkyDay {
  /** Local midnight that starts the day, and the one that ends it, in milliseconds. */
  start: number
  end: number
  /** The time now, refreshed every minute. */
  now: number
  location: ModGeoPoint
}

/** What a sky mod's `Layer` gets: the band's plot, the day and the sun along it. */
export interface ModSkyLayerProps {
  day: ModSkyDay
  plot: ModSkyPlot
  /** The sun's altitude in degrees at a day offset. */
  altitude: (offset: number) => number
  /** How dark the sky is for stars at a day offset, from 0 by day to 1 at night. */
  darkness: (offset: number) => number
  /** The day offset of solar noon, which tells dawn from dusk. */
  noon: number
  stars: readonly ModSkyStar[]
  reducedMotion: boolean
}

/**
 * The sky mod's reading of the day: `off` while its own switch is off, `loading` until the
 * first answer, `none` when there is nothing to show, and `ready` with words such as "Rain, 7 C".
 */
export interface ModSkyReport {
  state: 'off' | 'loading' | 'none' | 'ready'
  words: string | null
  icon: ModIcon | null
  /** Who the reading comes from, such as a forecast service. */
  source: string | null
  /** How clear the sky is at a day offset, from 0 under cloud to 1; Seti dims the stars by it. */
  clearness: (offset: number) => number
  /** How much the sun is veiled at a day offset, from 0 to 1; Seti greys the sun by it. */
  veiling: (offset: number) => number
}

/** What a sky mod's `Today` gets: the day, which part Seti asks for, and how Seti draws a fact. */
export interface ModSkyTodayProps {
  day: ModSkyDay
  /** `hours` is the strip of the hours ahead; `facts` are rows such as the wind, each a `Fact`. */
  part: 'hours' | 'facts'
  Fact: ComponentType<{ label: string; children: ReactNode }>
}

/** A bundled mod's part of the daylight band, for the one `sky` entry its manifest declares. */
export interface ModSky {
  id: string
  /** Drawn over the band's sky and under the sun and moon, inside the band's fade. */
  Layer: ComponentType<ModSkyLayerProps>
  /** A hook: the reading for the day, called once per band. */
  useReport: (day: ModSkyDay) => ModSkyReport
  /** A hook: where the user set the band to be, or null for the time zone's city. */
  useLocation: () => ModGeoPoint | null
  /** Its part of Today, drawn while its reading is not off. */
  Today?: ComponentType<ModSkyTodayProps>
  /** Its settings Today offers beside the day, such as the Weather switch and units. */
  settings?: readonly string[]
}
