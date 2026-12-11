import type { ModSky } from '@seti/mod-api'
import { Registry } from '@seti/shared'
import { useSyncExternalStore } from 'react'

/** A bundled mod's part of the daylight band, such as the weather. */
export interface SkyEntry {
  key: string
  /** The mod's id, for its settings. */
  mod: string
  /** What the band's error boundary calls it when it crashes. */
  name: string
  sky: ModSky
}

/** The sky mods enabled now; the first one registered draws into the band. */
export const skyEntries = new Registry<SkyEntry>('sky', (entry) => entry.key)

const first = () => skyEntries.list()[0] ?? null

/** The sky mod that draws into the band now, or null when none is on. */
export const useSkyEntry = (): SkyEntry | null => useSyncExternalStore(skyEntries.subscribe, first, first)
