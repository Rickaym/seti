import type { ModSkyReport } from '@seti/mod-api'
import { Cloud, CloudOff, MapPinOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { clock } from './model'
import { useSkyReading } from './reading-context'
import { upcomingSunEvent } from './today-model'

/** The weather part of the readout: its words, or that it is on its way or missing; null when off. */
export function WeatherWords({ report, className }: { report: ModSkyReport | null; className?: string }) {
  if (report === null || report.state === 'off') {
    return null
  }
  let Icon = report.icon ?? Cloud
  let words = report.words ?? ''
  if (report.state === 'loading') {
    Icon = Cloud
    words = 'Weather...'
  } else if (report.state === 'none') {
    Icon = CloudOff
    words = 'No forecast'
  }
  return (
    <span data-slot="sky-weather" className={cn('flex min-w-0 items-center gap-1.5', className)}>
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{words}</span>
    </span>
  )
}

/** "Sunset 04:02 PM", or tomorrow's sunrise once the sun has set. */
function SunWords({ className }: { className?: string }) {
  const { sky, now } = useSkyReading()
  const event = upcomingSunEvent(sky, now)
  if (event === null) {
    return null
  }
  return (
    <span className={cn('whitespace-nowrap', className)}>
      {event.kind === 'sunrise' ? 'Sunrise' : 'Sunset'} <span className="tabular-nums">{clock(event.at)}</span>
    </span>
  )
}

/** The sky bar's words beside the band: the time, the weather, the next sun event. */
export function Readout() {
  const { now, sky, report } = useSkyReading()
  const zoneOnly = report !== null && report.state !== 'off' && sky.location.basis !== 'Location'
  return (
    <>
      <span className="font-medium text-foreground tabular-nums">{clock(now)}</span>
      <WeatherWords report={report} className="max-w-44" />
      <SunWords />
      {zoneOnly && (
        <span className="flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5">
          <MapPinOff className="size-3" />
          Time zone
        </span>
      )}
    </>
  )
}

/** The phone strip's words: the weather while it is on, else the next sun event. */
export function StripReadout() {
  const { report } = useSkyReading()
  const weather = report !== null && report.state !== 'off'
  return weather ? <WeatherWords report={report} /> : <SunWords className="min-w-0 truncate" />
}
