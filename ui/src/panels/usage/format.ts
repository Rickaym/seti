/** A count with thousands separators. */
export const countLabel = (n: number): string => n.toLocaleString('en-US')

/** A share as a percent with one decimal under 10, or a dash when there is nothing to share. */
export function shareLabel(part: number, whole: number): string {
  if (whole <= 0) {
    return '-'
  }
  const percent = (part / whole) * 100
  return `${percent > 0 && percent < 10 ? percent.toFixed(1) : String(Math.round(percent))}%`
}

/** The share as a number, so a column sorts by it. */
export const share = (part: number, whole: number): number => (whole <= 0 ? 0 : part / whole)

/** Calls per UTC hour moved to the viewer's clock, by whole hours. */
export function localHours(hours: readonly number[], offsetMinutes: number): number[] {
  const shift = Math.round(-offsetMinutes / 60)
  return hours.map((_, hour) => hours[(((hour - shift) % 24) + 24) % 24] ?? 0)
}
