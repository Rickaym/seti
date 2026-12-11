import type { ModSkyLayerProps, ModSkyReport } from '@seti/mod-api'
import { createContext, useContext, type ComponentType } from 'react'
import type { Sky } from './model'

/** The day as the sky bar shows it: the time, the sky worked out for it, and the sky mod's part. */
export interface SkyReading {
  now: number
  sky: Sky
  /** The sky mod's reading, or null while no sky mod is on. */
  report: ModSkyReport | null
  Layer: ComponentType<ModSkyLayerProps> | null
}

export const ReadingContext = createContext<SkyReading | null>(null)

/** The day the nearest `SkyReadingProvider` worked out. */
export function useSkyReading(): SkyReading {
  const reading = useContext(ReadingContext)
  if (reading === null) {
    throw new Error('The sky reading is read inside a SkyReadingProvider')
  }
  return reading
}
