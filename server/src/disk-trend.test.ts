import { diskTrendText } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { diskLevel, diskTrend, type DiskSample } from './disk-trend.js'

const HOUR = 60 * 60 * 1000
const GB = 1e9
const TOTAL = 500 * GB

/** Hourly samples over `hours`, losing `perDay` a day from `start` free, ending at `now`. */
function falling(hours: number, start: number, perDay: number, now: number): DiskSample[] {
  return Array.from({ length: hours + 1 }, (_, i) => ({
    at: now - (hours - i) * HOUR,
    free: start - (perDay * i) / 24 + (i % 2 === 0 ? 0.1 : -0.1) * GB,
  }))
}

describe('the disk trend', () => {
  const now = Date.parse('2026-12-02T22:00:00.000Z')

  it('reads a steady loss as a daily rate and the days until full', () => {
    const trend = diskTrend(falling(72, 86 * GB, 14 * GB, now), TOTAL, now)
    expect((trend.loss_per_day ?? 0) / GB).toBeCloseTo(14, 0)
    expect(trend.days_left).toBeCloseTo(3, 0)
    expect(diskTrendText(trend)).toBe('losing about 13 GB a day; full in about 3 days')
  })

  it('starts after the last clean, so space freed does not read as a gain', () => {
    const before = falling(48, 100 * GB, 20 * GB, now - 25 * HOUR)
    const after = falling(24, 90 * GB, 14 * GB, now)
    const trend = diskTrend([...before, ...after], TOTAL, now)
    expect((trend.loss_per_day ?? 0) / GB).toBeCloseTo(14, 0)
  })

  it('says nothing without a clear loss: too few hours, a flat disk or noise', () => {
    expect(diskTrend(falling(6, 80 * GB, 14 * GB, now), TOTAL, now).loss_per_day).toBeNull()
    expect(diskTrend(falling(72, 80 * GB, 0, now), TOTAL, now).loss_per_day).toBeNull()
    const noise = Array.from({ length: 48 }, (_, i) => ({ at: now - i * HOUR, free: (80 + (i % 3) * 5) * GB }))
    expect(diskTrend(noise, TOTAL, now).loss_per_day).toBeNull()
    expect(diskTrendText({ loss_per_day: null, days_left: null })).toBeNull()
  })

  it('leaves out a projection too far off to matter', () => {
    expect(diskTrendText({ loss_per_day: 2 * GB, days_left: 120 })).toBe('losing about 1.9 GB a day')
  })
})

describe('the disk level', () => {
  it('fails under 5% free and warns under 10% free or within 3 days of full', () => {
    expect(diskLevel(20 * GB, TOTAL, null)).toBe('failure')
    expect(diskLevel(44 * GB, TOTAL, null)).toBe('warning')
    expect(diskLevel(100 * GB, TOTAL, 2.5)).toBe('warning')
    expect(diskLevel(100 * GB, TOTAL, 7)).toBe('ok')
    expect(diskLevel(100 * GB, TOTAL, null)).toBe('ok')
  })
})
