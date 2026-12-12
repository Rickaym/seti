const BROWSERS: readonly [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/CriOS\/|Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
  [/AppleWebKit\/.*Mobile\//, 'Web app'],
]

const SYSTEMS: readonly [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Mac OS X|Macintosh/, 'Mac'],
  [/Windows/, 'Windows'],
  [/Linux|X11/, 'Linux'],
]

const match = (table: readonly [RegExp, string][], ua: string) => table.find(([test]) => test.test(ua))?.[1]

/** The operating system a user agent names, such as Android, or undefined. */
export const deviceSystem = (ua: string): string | undefined => match(SYSTEMS, ua)

/**
 * A device as Seti names it, such as Safari on iPhone: the browser and system families only, so
 * nothing that tells one person's device from another's is kept or shown.
 */
export function deviceLabel(ua: string): string {
  const browser = match(BROWSERS, ua) ?? 'Browser'
  const system = deviceSystem(ua)
  return system === undefined ? browser : `${browser} on ${system}`
}
