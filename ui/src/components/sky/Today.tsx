import type { ModSkyDay, ModSkyTodayProps } from '@seti/mod-api'
import { MapPin, Settings } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Button } from '@/components/ui/button'
import { DaylightBand } from './DaylightBand'
import { WeatherWords } from './Readout'
import { SkySettings } from './SkySettings'
import type { Daylight } from './daylight'
import { clock } from './model'
import { moonState } from './moon'
import { useSkyReading } from './reading-context'
import type { SkyEntry } from './sky-entries'
import { dayLength, moonWords } from './today-model'

/** One labelled fact of Today, such as the moon or the wind. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-border py-2 first:border-t-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  )
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border px-2.5 py-2">
      <div className="text-meta text-muted-foreground">{label}</div>
      <div className="font-prose text-base tabular-nums">{value}</div>
    </div>
  )
}

function whereWords(basis: string, lat: number, lon: number): string {
  return basis === 'Location' ? `${lat.toFixed(1)}, ${lon.toFixed(1)}` : `${basis}, from your time zone`
}

/** The sky mod's part of Today, in its own boundary so a crash leaves the rest. */
function ModPart({ entry, day, part }: { entry: SkyEntry; day: ModSkyDay; part: ModSkyTodayProps['part'] }) {
  const { Today: Part } = entry.sky
  if (Part === undefined) {
    return null
  }
  return (
    <ErrorBoundary name={entry.name} kind="item">
      <Part day={day} part={part} Fact={Fact} />
    </ErrorBoundary>
  )
}

function SunTiles({ day }: { day: Daylight }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      <Tile label="Sunrise" value={day.sunrise === null ? 'None' : clock(day.sunrise)} />
      <Tile label="Sunset" value={day.sunset === null ? 'None' : clock(day.sunset)} />
      <Tile label="Daylight" value={dayLength(day)} />
    </div>
  )
}

/** The day in full: the band, sun times, the sky mod's hours and facts, the moon and its settings. */
export function Today({ entry }: { entry: SkyEntry | null }) {
  const { now, sky, report } = useSkyReading()
  const { location } = sky
  const moon = moonState(now, location)
  const skyDay = useMemo<ModSkyDay>(
    () => ({ start: sky.start, end: sky.end, now, location: { lat: location.lat, lon: location.lon } }),
    [sky.start, sky.end, now, location],
  )
  const weather = report !== null && report.state !== 'off'
  const modPart = weather ? entry : null
  const source = weather ? report.source : null
  return (
    <div className="grid gap-3 text-xs" data-slot="sky-today">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
          {weather ? <WeatherWords report={report} /> : 'Today'}
        </h2>
        <span className="text-muted-foreground tabular-nums">{clock(now)}</span>
      </div>
      <div className="flex h-16 overflow-hidden rounded-lg border border-border">
        <DaylightBand />
      </div>
      <SunTiles day={sky.day} />
      {modPart !== null && <ModPart entry={modPart} day={skyDay} part="hours" />}
      <dl>
        <Fact label="Moon">{moonWords(moon)}</Fact>
        {modPart !== null && <ModPart entry={modPart} day={skyDay} part="facts" />}
        <Fact label="Where">{whereWords(location.basis, location.lat, location.lon)}</Fact>
        {source !== null && <Fact label="Forecast">{source}</Fact>}
      </dl>
      {entry !== null && <SkySettings entry={entry} />}
    </div>
  )
}

/** Links to the sky mod's own settings page, and to its location setting. */
export function TodayLinks({ entry, onGo }: { entry: SkyEntry; onGo: () => void }) {
  const page = `#settings/${entry.mod}.settings`
  return (
    <div className="flex items-center justify-between gap-2">
      <Button asChild variant="outline" size="sm">
        <a href={`${page}/location`} onClick={onGo}>
          <MapPin />
          Set location
        </a>
      </Button>
      <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
        <a href={page} onClick={onGo}>
          <Settings />
          {`${entry.name} mod`}
        </a>
      </Button>
    </div>
  )
}
