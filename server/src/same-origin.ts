import type { MiddlewareHandler } from 'hono'
import { needsOrigin } from './access.js'
import { fail } from './http.js'

/**
 * Only Seti's own page may make the request: a browser says where a request came from in
 * Sec-Fetch-Site, and a request that does not must carry its own credential, not ride a session
 * cookie. Guards a GET that does work a cross-site page must not start; `refusal` says so.
 */
export const sameOriginOnly =
  (refusal: string): MiddlewareHandler =>
  async (c, next) => {
    const site = c.req.header('sec-fetch-site')
    if (site === undefined ? needsOrigin(c.req.path) : site !== 'same-origin') {
      return fail(c, 403, 'Forbidden', refusal)
    }
    await next()
    return undefined
  }
