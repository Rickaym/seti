import type { ModSkyTodayProps } from '@seti/mod-api'
import { degrees, nextHours, windText } from './hours'
import { conditionIcon } from './icons'
import type { WeatherReport } from './report.js'
import type { TemperatureUnit } from './weather'

const hourOf = (at: string) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric' })

interface WeatherTodayProps extends Omit<ModSkyTodayProps, 'day'> {
  report: WeatherReport
  now: number
  units: TemperatureUnit
}

/** The weather's part of Today: the next six hours, or facts such as the wind. */
export function WeatherToday({ report, now, units, part, Fact }: WeatherTodayProps) {
  if (part === 'facts') {
    return <Fact label="Wind">{windText(report.current, units)}</Fact>
  }
  return (
    <ol aria-label="The hours ahead" className="grid grid-cols-6 gap-1 text-center">
      {nextHours(report, now, 6).map(({ sample, now: current }) => {
        const Icon = conditionIcon(sample)
        return (
          <li
            key={sample.at}
            aria-label={`${current ? 'Now' : hourOf(sample.at)}: ${sample.label}, ${degrees(sample, units)}`}
            className={`grid justify-items-center gap-1 rounded-lg py-1.5 ${current ? 'bg-secondary' : ''}`}
          >
            <span className="text-2xs text-muted-foreground">{current ? 'Now' : hourOf(sample.at)}</span>
            <Icon className="size-4" />
            <span className="tabular-nums">{degrees(sample, units)}</span>
          </li>
        )
      })}
    </ol>
  )
}
