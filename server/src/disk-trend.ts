import type { DiskLevel } from '@seti/shared'

const DAY_MS = 24 * 60 * 60 * 1000

/** Free space this close to full fills within a day at the rates agents' clones are made. */
export const FAILURE_FREE_SHARE = 0.05

/** A floor on a disk of `total` bytes: Seti's failure level, or `minimum` bytes when that is more. */
export const diskFloorBytes = (total: number, minimum: number): number => Math.max(total * FAILURE_FREE_SHARE, minimum)
/** Under this share free there is room for a few days of clones, so it warns before the failure. */
const WARNING_FREE_SHARE = 0.1
/** A disk the trend fills within this many days warns, leaving time to clean before it is full. */
const WARNING_DAYS_LEFT = 3
/** The trend looks back a week, so a weekly rhythm of work shows as one rate. */
export const TREND_WINDOW_MS = 7 * DAY_MS
/** Fewer hours of samples than this say nothing about a daily rate. */
const TREND_MIN_SPAN_MS = 12 * 60 * 60 * 1000
const TREND_MIN_SAMPLES = 6
/** A fit explaining less of the movement than this is noise, not a trend. */
const TREND_MIN_FIT = 0.5
/** A loss smaller than this share of the disk a day is not worth a line. */
const TREND_MIN_LOSS_SHARE = 0.002
/** A rise past this share of the disk between two reads is a clean, so the trend starts after it. */
const CLEAN_RISE_SHARE = 0.01

export interface DiskSample {
  at: number
  free: number
}

export interface DiskTrend {
  loss_per_day: number | null
  days_left: number | null
}

/** The samples since the last clean, so a cleanup does not read as space growing back. */
function sinceLastClean(samples: readonly DiskSample[], total: number): DiskSample[] {
  let start = 0
  for (let i = 1; i < samples.length; i += 1) {
    const rise = (samples[i]?.free ?? 0) - (samples[i - 1]?.free ?? 0)
    if (rise > total * CLEAN_RISE_SHARE) {
      start = i
    }
  }
  return samples.slice(start)
}

/** The least-squares slope in bytes per millisecond, and how much of the movement it explains. */
function fit(samples: readonly DiskSample[]): { slope: number; r2: number } {
  const n = samples.length
  const meanAt = samples.reduce((sum, s) => sum + s.at, 0) / n
  const meanFree = samples.reduce((sum, s) => sum + s.free, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (const s of samples) {
    sxy += (s.at - meanAt) * (s.free - meanFree)
    sxx += (s.at - meanAt) ** 2
    syy += (s.free - meanFree) ** 2
  }
  const slope = sxx === 0 ? 0 : sxy / sxx
  return { slope, r2: syy === 0 ? 0 : (sxy * sxy) / (sxx * syy) }
}

/** How fast free space falls over the window, when it falls steadily; nothing otherwise. */
export function diskTrend(samples: readonly DiskSample[], total: number, now: number): DiskTrend {
  const none = { loss_per_day: null, days_left: null }
  const recent = sinceLastClean(
    samples.filter((s) => now - s.at <= TREND_WINDOW_MS).sort((a, b) => a.at - b.at),
    total,
  )
  const first = recent[0]
  const last = recent.at(-1)
  if (first === undefined || last === undefined || recent.length < TREND_MIN_SAMPLES) {
    return none
  }
  if (last.at - first.at < TREND_MIN_SPAN_MS) {
    return none
  }
  const { slope, r2 } = fit(recent)
  const loss = -slope * DAY_MS
  if (r2 < TREND_MIN_FIT || loss < total * TREND_MIN_LOSS_SHARE) {
    return none
  }
  return { loss_per_day: loss, days_left: last.free / loss }
}

/** Failure under 5% free; a warning under 10% free or when the trend fills it within 3 days. */
export function diskLevel(free: number, total: number, daysLeft: number | null): DiskLevel {
  const share = total > 0 ? free / total : 1
  if (share < FAILURE_FREE_SHARE) {
    return 'failure'
  }
  return share < WARNING_FREE_SHARE || (daysLeft !== null && daysLeft <= WARNING_DAYS_LEFT) ? 'warning' : 'ok'
}

const RANK: Record<DiskLevel, number> = { ok: 0, warning: 1, failure: 2 }

export const worstLevel = (levels: readonly DiskLevel[]): DiskLevel =>
  levels.reduce<DiskLevel>((worst, level) => (RANK[level] > RANK[worst] ? level : worst), 'ok')

/** Whether `next` is worse than `before`, so the user hears of it. */
export const worsened = (before: DiskLevel, next: DiskLevel): boolean => RANK[next] > RANK[before]
