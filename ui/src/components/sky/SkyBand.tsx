import { ErrorBoundary } from '@/components/ErrorBoundary'
import { DaylightBand } from './DaylightBand'
import { SkyReadingProvider } from './reading'
import { useSkyEntry } from './sky-entries'

/**
 * The daylight band across the bar. The Calm sky bar draws it `always`; the classic header keeps
 * today's behaviour and draws it only while a sky mod is on, else the gap it would fill.
 */
export function SkyBand({ always = false }: { always?: boolean }) {
  const entry = useSkyEntry()
  if (!always && entry === null) {
    return <div aria-hidden data-slot="header-gap" className="min-w-0 flex-1 self-stretch" />
  }
  return (
    <ErrorBoundary name={entry?.name ?? 'Daylight'} kind="item">
      <SkyReadingProvider>
        <DaylightBand />
      </SkyReadingProvider>
    </ErrorBoundary>
  )
}
