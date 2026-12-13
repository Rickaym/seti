import { CloudMoon, CloudRain, Moon, Sun } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { degrees, hourOf, nextHours, windText } from './hours'
import { conditionIcon } from './icons'
import { previewReport } from './weather'

const NOW = Date.parse('2026-06-21T12:30:00Z')

describe("the weather's part of Today", () => {
  const report = previewReport('rain', NOW)

  it('lists now, then the next five full hours', () => {
    const hours = nextHours(report, NOW, 6)
    expect(hours).toHaveLength(6)
    expect(hours[0]).toEqual({ sample: report.current, now: true })
    expect(hours.slice(1).map(({ sample }) => sample.at)).toEqual([
      '2026-06-21T13:00:00.000Z',
      '2026-06-21T14:00:00.000Z',
      '2026-06-21T15:00:00.000Z',
      '2026-06-21T16:00:00.000Z',
      '2026-06-21T17:00:00.000Z',
    ])
  })

  it('names temperatures and the wind in the chosen units', () => {
    const sample = { ...report.current, temperature: 6.6, wind_speed: 18, wind_direction: 268 }
    expect(degrees(sample, 'C')).toBe('7 C')
    expect(degrees(sample, 'F')).toBe('44 F')
    expect(windText(sample, 'C')).toBe('18 km/h from the west')
    expect(windText({ ...sample, wind_direction: 350 }, 'F')).toBe('11 mph from the north')
    expect(windText({ ...sample, wind_speed: 0.4 }, 'C')).toBe('Calm')
  })

  it('names the hours ahead in 12-hour form, midnight and noon as 12', () => {
    const local = (hour: number) => new Date(2026, 5, 21, hour).toISOString()
    expect(hourOf(local(14))).toBe('2 PM')
    expect(hourOf(local(9))).toBe('9 AM')
    expect(hourOf(local(0))).toBe('12 AM')
    expect(hourOf(local(12))).toBe('12 PM')
  })

  it('draws the moon in place of the sun at night', () => {
    expect(conditionIcon({ condition: 'clear', is_day: true })).toBe(Sun)
    expect(conditionIcon({ condition: 'clear', is_day: false })).toBe(Moon)
    expect(conditionIcon({ condition: 'partly_cloudy', is_day: false })).toBe(CloudMoon)
    expect(conditionIcon({ condition: 'rain', is_day: false })).toBe(CloudRain)
  })
})
