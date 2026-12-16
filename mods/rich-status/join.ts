/** A video service whose links show a Join or Open button, and the key of its mark. */
export interface CallService {
  /** The name a detail line and the tile's tooltip use. */
  name: string
  /** The key of its mark in Seti's set, or null for one with no mark. */
  icon: string | null
}

const SERVICES: readonly (CallService & { matches: (host: string) => boolean })[] = [
  { name: 'Google Meet', icon: 'googlemeet', matches: (host) => host === 'meet.google.com' },
  { name: 'Zoom', icon: 'zoom', matches: (host) => host === 'zoom.us' || host.endsWith('.zoom.us') },
  { name: 'Microsoft Teams', icon: null, matches: (host) => host === 'teams.microsoft.com' },
  { name: 'Webex', icon: 'webex', matches: (host) => host === 'webex.com' || host.endsWith('.webex.com') },
  { name: 'Jitsi Meet', icon: 'jitsi', matches: (host) => host === 'meet.jit.si' },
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
export function callService(link: string | null): CallService | null {
  const url = link === null ? null : httpsUrl(link.trim())
  const service = url === null ? null : serviceOf(url)
  return service === null ? null : { name: service.name, icon: service.icon }
}

/** The name of the video service a join link opens, or null for any other link. */
export const serviceName = (link: string | null): string | null => callService(link)?.name ?? null
