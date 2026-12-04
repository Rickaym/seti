const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
]

/** When a drawing was last edited, in words such as "5 minutes ago" or "just now". */
export function editedAgo(at: string, now = Date.now()): string {
  const seconds = Math.round((now - Date.parse(at)) / 1000)
  if (!Number.isFinite(seconds) || seconds < 60) {
    return 'just now'
  }
  const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  const [unit, size] = UNITS.find(([, length]) => seconds >= length) ?? ['minute', 60]
  return format.format(-Math.floor(seconds / size), unit)
}
