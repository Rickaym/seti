/**
 * A request path as a router that squeezes slashes and decodes plain characters would read it:
 * escapes of letters, digits and `-._~` decoded, empty and dot segments gone, no trailing slash.
 * Escapes of anything else, such as `%2F` inside a branch name, stay as sent.
 */
export function routePath(pathname: string): string {
  const decoded = pathname.replace(/%([0-9a-f]{2})/gi, (escape, hex: string) => {
    const char = String.fromCharCode(Number.parseInt(hex, 16))
    return /^[\w.~-]$/.test(char) ? char : escape
  })
  const parts: string[] = []
  for (const part of decoded.split('/')) {
    if (part === '..') {
      parts.pop()
    } else if (part !== '' && part !== '.') {
      parts.push(part)
    }
  }
  return `/${parts.join('/')}`
}

/** The branch a ref path names, decoded as GitHub reads it; the path as given when it cannot. */
export function branchOf(encoded: string): string {
  try {
    return decodeURIComponent(encoded)
  } catch {
    return encoded
  }
}

/** A branch name as a URL path, each segment escaped and its slashes kept. */
export const branchPath = (branch: string) => branch.split('/').map(encodeURIComponent).join('/')

/** The path part of a request target as the client sent it, before its query or fragment. */
export const sentPath = (requestPath: string): string => requestPath.split(/[?#]/)[0] ?? ''

/** Headers and parameters some servers read as another method than the request line's. */
const OVERRIDES = ['x-http-method-override', 'x-http-method', 'x-method-override']

/** Bodies some servers read a `_method` from, which no client of GitHub's API sends. */
const FORMS = /^\s*(?:application\/x-www-form-urlencoded|multipart\/form-data)\b/i

/**
 * Whether a request to GitHub could be read as another method than the one it names: an override
 * header, a `_method` parameter, or a form body to the API.
 */
export function overridesMethod(
  host: string,
  requestPath: string,
  headers: Readonly<Record<string, string | string[] | undefined>>,
): boolean {
  if (OVERRIDES.some((name) => headers[name] !== undefined)) {
    return true
  }
  const query = requestPath.includes('?') ? requestPath.slice(requestPath.indexOf('?') + 1) : ''
  if (new URLSearchParams(query).has('_method')) {
    return true
  }
  const type = headers['content-type']
  return host === 'api.github.com' && typeof type === 'string' && FORMS.test(type)
}
