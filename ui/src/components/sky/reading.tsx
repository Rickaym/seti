import type { ModSkyDay } from '@seti/mod-api'
import { useMemo, type ReactNode } from 'react'
import { useMinute } from '@/hooks/useMinute'
import { dayBounds, type Sky, skyOf } from './model'
import { ReadingContext } from './reading-context'
import { type SkyEntry, useSkyEntry } from './sky-entries'
import type { GeoPoint } from './solar'

function useSky(now: number, chosen: GeoPoint | null): Sky {
  const { start, end } = dayBounds(now)
  const lat = chosen?.lat ?? null
  const lon = chosen?.lon ?? null
  return useMemo(() => skyOf(start, end, lat === null || lon === null ? null : { lat, lon }), [start, end, lat, lon])
}

function Plain({ children }: { children: ReactNode }) {
  const now = useMinute()
  const sky = useSky(now, null)
  const reading = useMemo(() => ({ now, sky, report: null, Layer: null }), [now, sky])
  return <ReadingContext value={reading}>{children}</ReadingContext>
}

function WithSkyMod({ entry, children }: { entry: SkyEntry; children: ReactNode }) {
  const now = useMinute()
  const sky = useSky(now, entry.sky.useLocation())
  const { start, end, location } = sky
  const day = useMemo<ModSkyDay>(
    () => ({ start, end, now, location: { lat: location.lat, lon: location.lon } }),
    [start, end, now, location],
  )
  const report = entry.sky.useReport(day)
  const { Layer } = entry.sky
  const reading = useMemo(() => ({ now, sky, report, Layer }), [now, sky, report, Layer])
  return <ReadingContext value={reading}>{children}</ReadingContext>
}

/** Works out the day once for the band and the words beside it, with the sky mod that is on. */
export function SkyReadingProvider({ children }: { children: ReactNode }) {
  const entry = useSkyEntry()
  return entry === null ? (
    <Plain>{children}</Plain>
  ) : (
    <WithSkyMod key={entry.key} entry={entry}>
      {children}
    </WithSkyMod>
  )
}
