import type { ModSkyReport } from '@seti/mod-api'
import { Cloud, CloudOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { clock } from './model'
import { useSkyReading } from './reading-context'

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

/** The sky bar's words beside the band: the time, then the weather once a forecast is ready. */
export function Readout() {
  const { now, report } = useSkyReading()
  return (
    <>
      <span className="font-medium text-foreground tabular-nums">{clock(now)}</span>
      {report?.state === 'ready' && <WeatherWords report={report} className="max-w-44" />}
    </>
  )
}

/** The phone strip's words: the weather while there is one, else the time. */
export function StripReadout() {
  const { now, report } = useSkyReading()
  if (report?.state === 'ready') {
    return <WeatherWords report={report} />
  }
  return <span className="font-medium text-foreground tabular-nums">{clock(now)}</span>
}
