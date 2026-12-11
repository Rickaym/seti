import { ErrorBoundary } from '@/components/ErrorBoundary'
import { DaylightBand } from './DaylightBand'
import { SkyReadingProvider } from './reading'
import { useSkyEntry } from './sky-entries'

/** The classic header's band, drawn while a sky mod is on, else the gap it would fill. */
export function SkyBand() {
  const entry = useSkyEntry()
  if (entry === null) {
    return <div aria-hidden data-slot="header-gap" className="min-w-0 flex-1 self-stretch" />
  }
  return (
    <ErrorBoundary name={entry.name} kind="item">
      <SkyReadingProvider>
        <DaylightBand />
      </SkyReadingProvider>
    </ErrorBoundary>
  )
}
