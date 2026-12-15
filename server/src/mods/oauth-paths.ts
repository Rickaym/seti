import { isRecord, type ModOauthProvider } from '@seti/shared'
import { HttpError } from '../http.js'

const QUERY_VALUE = /^[\x20-\x7E]{0,200}$/
const QUERY_MAX = 10

/** The query a mod sends with a read: only names the path lists, each a short printable value. */
function checkedQuery(query: unknown, allowed: readonly string[], path: string): [string, string][] {
  if (query === undefined) {
    return []
  }
  if (!isRecord(query) || Array.isArray(query)) {
    throw new HttpError(400, 'A read takes its query as an object of names and values')
  }
  const entries = Object.entries(query)
  if (entries.length > QUERY_MAX) {
    throw new HttpError(400, `A read takes at most ${String(QUERY_MAX)} query parameters`)
  }
  return entries.map(([name, value]) => {
    if (!allowed.includes(name)) {
      throw new HttpError(403, `The grant does not let the mod send ${name.slice(0, 40)} to ${path}`)
    }
    if (typeof value !== 'string' || !QUERY_VALUE.test(value)) {
      throw new HttpError(400, `The value of ${name} is up to 200 printable characters`)
    }
    return [name, value]
  })
}

/**
 * The one URL a read may GET: the provider's API host and a path exactly as the grant names it,
 * with the query built by Seti. Anything else, such as another host, an absolute URL, `..` or an
 * encoded slash, matches no granted path and is refused before any request.
 */
export function readTarget(provider: ModOauthProvider, path: unknown, query: unknown): URL {
  const granted = typeof path === 'string' ? provider.paths.find((entry) => entry.path === path) : undefined
  if (granted === undefined) {
    throw new HttpError(403, `The grant does not let the mod read that path of ${provider.label}`)
  }
  const url = new URL(`https://${provider.api}${granted.path}`)
  for (const [name, value] of checkedQuery(query, granted.query, granted.path)) {
    url.searchParams.set(name, value)
  }
  if (url.hostname !== provider.api || url.pathname !== granted.path || url.port !== '') {
    throw new HttpError(403, `The grant does not let the mod read that path of ${provider.label}`)
  }
  return url
}

/** The path as the mod's log may name it: a granted one, else words that say it was not. */
export function loggedPath(provider: ModOauthProvider | undefined, path: unknown): string {
  const granted = provider?.paths.some((entry) => entry.path === path) === true
  return granted && typeof path === 'string' ? path : 'a path it was not granted'
}
