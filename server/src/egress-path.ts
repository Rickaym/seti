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

/**
 * The branch or tag a `/git/refs/<ref>` route names, as GitHub reads it: decoded once, a leading
 * `refs/` dropped and repeated slashes squeezed. Null for any other ref, or one that does not
 * decode cleanly.
 */
export function refOf(encoded: string): { tag: boolean; name: string } | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(encoded)
  } catch {
    return null
  }
  const parts = decoded.split('/').filter((part) => part !== '')
  if (parts[0] === 'refs') {
    parts.shift()
  }
  const [space, ...name] = parts
  const clean = !decoded.includes('%') && name.length > 0 && name.every((part) => part !== '.' && part !== '..')
  if (!clean || (space !== 'heads' && space !== 'tags')) {
    return null
  }
  return { tag: space === 'tags', name: name.join('/') }
}

/** The route fully decoded, as a server that decodes `%2F` too would read it; null if it cannot. */
export function decodedRoute(route: string): string | null {
  try {
    return routePath(decodeURIComponent(route))
  } catch {
    return null
  }
}

/** A branch name as a URL path, each segment escaped and its slashes kept. */
export const branchPath = (branch: string) => branch.split('/').map(encodeURIComponent).join('/')

/** The path part of a request target as the client sent it, before its query or fragment. */
export const sentPath = (requestPath: string): string => requestPath.split(/[?#]/)[0] ?? ''

/** Headers and parameters some servers read as another method than the request line's. */
const OVERRIDES = ['x-http-method-override', 'x-http-method', 'x-method-override']

/** Bodies some servers read a `_method` field from. */
const FORMS = /^\s*(?:application\/x-www-form-urlencoded|multipart\/form-data)\b/i

/**
 * Whether a request to GitHub names another method than its own in its head: an override header
 * or a `_method` parameter.
 */
export function overridesMethod(
  requestPath: string,
  headers: Readonly<Record<string, string | string[] | undefined>>,
): boolean {
  if (OVERRIDES.some((name) => headers[name] !== undefined)) {
    return true
  }
  const query = requestPath.includes('?') ? requestPath.slice(requestPath.indexOf('?') + 1) : ''
  return new URLSearchParams(query).has('_method')
}

/** Whether a write to the API sends a form body, which may name another method in a field. */
export const sendsForm = (host: string, headers: Readonly<Record<string, string | string[] | undefined>>) => {
  const type = headers['content-type']
  return host === 'api.github.com' && typeof type === 'string' && FORMS.test(type)
}

/** Whether a form body names another method, or could, since the proxy did not read it in full. */
export function formOverrides(body: Buffer | null): boolean {
  if (body === null) {
    return true
  }
  const text = body.toString('utf8')
  return new URLSearchParams(text).has('_method') || /name="?_method"?/i.test(text)
}
