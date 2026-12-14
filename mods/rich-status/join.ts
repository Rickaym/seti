/** The video services whose links show a Join or Open button, by the name a detail line uses. */
const SERVICES: readonly { name: string; matches: (host: string) => boolean }[] = [
  { name: 'Google Meet', matches: (host) => host === 'meet.google.com' },
  { name: 'Zoom', matches: (host) => host === 'zoom.us' || host.endsWith('.zoom.us') },
  { name: 'Microsoft Teams', matches: (host) => host === 'teams.microsoft.com' },
]

const serviceOf = (url: URL) => SERVICES.find((service) => service.matches(url.hostname)) ?? null

/** A parsed https link with no login, port or odd host, or null. */
function httpsUrl(text: string): URL | null {
  if (text.length > 2000) {
    return null
  }
  try {
    const url = new URL(text)
    const plain = url.protocol === 'https:' && url.username === '' && url.password === '' && url.port === ''
    return plain && url.hostname !== '' ? url : null
  } catch {
    return null
  }
}

/** The link as a Join button opens it, only for https on an allowed video service; else null. */
export function joinLink(text: string | null): string | null {
  const url = text === null ? null : httpsUrl(text.trim())
  return url !== null && serviceOf(url) !== null ? url.href : null
}

/** The video service a join link opens, such as Google Meet, or null for any other link. */
export function serviceName(link: string | null): string | null {
  const url = link === null ? null : httpsUrl(link)
  return url === null ? null : (serviceOf(url)?.name ?? null)
}
