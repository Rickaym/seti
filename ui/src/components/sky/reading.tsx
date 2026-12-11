import type { ModSkyDay } from '@seti/mod-api'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { useMinute } from '@/hooks/useMinute'
import { dayBounds, type Sky, skyOf } from './model'
import { ReadingContext, type SkyReading } from './reading-context'
import { type SkyEntry, useSkyEntry } from './sky-entries'
import type { GeoPoint } from './solar'

/** What the sky mod read of the day, with the entry it came from. */
interface ModReading extends Omit<SkyReading, 'now'> {
  key: string
}

function useSky(now: number, chosen: GeoPoint | null): Sky {
  const { start, end } = dayBounds(now)
  const lat = chosen?.lat ?? null
  const lon = chosen?.lon ?? null
  return useMemo(() => skyOf(start, end, lat === null || lon === null ? null : { lat, lon }), [start, end, lat, lon])
}

/** Calls the sky mod's hooks and hands their reading up, so the band never remounts for a mod. */
function SkyModReader({
  entry,
  now,
  onReading,
}: {
  entry: SkyEntry
  now: number
  onReading: (reading: ModReading | null) => void
}) {
  const sky = useSky(now, entry.sky.useLocation())
  const { start, end, location } = sky
  const day = useMemo<ModSkyDay>(
    () => ({ start, end, now, location: { lat: location.lat, lon: location.lon } }),
    [start, end, now, location],
  )
  const report = entry.sky.useReport(day)
  const { key } = entry
  const { Layer } = entry.sky
  useEffect(() => {
    onReading({ key, sky, report, Layer })
  }, [onReading, key, sky, report, Layer])
  useEffect(
    () => () => {
      onReading(null)
    },
    [onReading],
  )
  return null
}

/** Works out the day once for the band and the words beside it, with the sky mod that is on. */
export function SkyReadingProvider({ children }: { children: ReactNode }) {
  const entry = useSkyEntry()
  const now = useMinute()
  const plain = useSky(now, null)
  const [fromMod, setFromMod] = useState<ModReading | null>(null)
  const current = entry !== null && fromMod?.key === entry.key ? fromMod : null
  const reading = useMemo<SkyReading>(
    () =>
      current === null
        ? { now, sky: plain, report: null, Layer: null }
        : { now, sky: current.sky, report: current.report, Layer: current.Layer },
    [now, plain, current],
  )
  return (
    <>
      {entry !== null && (
        <ErrorBoundary key={entry.key} name={entry.name} kind="item">
          <SkyModReader entry={entry} now={now} onReading={setFromMod} />
        </ErrorBoundary>
      )}
      <ReadingContext value={reading}>{children}</ReadingContext>
    </>
  )
}
