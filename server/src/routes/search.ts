import { conversationSearchQuery } from '@seti/shared'
import { Hono, type MiddlewareHandler } from 'hono'
import { needsOrigin } from '../access.js'
import { searchConversations } from '../conversation-search.js'
import { userOnly } from '../ea-guard.js'
import { fail, ok, valid } from '../http.js'
import { SearchSkipped } from '../search-gate.js'

/**
 * Only Seti's own page may search: a browser says where a request came from in Sec-Fetch-Site,
 * and a request that does not must carry its own credential, not ride a session cookie.
 */
const sameOriginOnly: MiddlewareHandler = async (c, next) => {
  const site = c.req.header('sec-fetch-site')
  if (site === undefined ? needsOrigin(c.req.path) : site !== 'same-origin') {
    return fail(c, 403, 'Forbidden', "Search answers only Seti's own page")
  }
  await next()
  return undefined
}

/** Search across every agent's conversation, the user's alone for now. */
export const searchRoutes = new Hono().get(
  '/',
  sameOriginOnly,
  userOnly("search every agent's conversation"),
  valid('query', conversationSearchQuery),
  async (c) => {
    const { q, cursor, related } = c.req.valid('query')
    try {
      return ok(c, await searchConversations({ q, cursor, related, signal: c.req.raw.signal }))
    } catch (e) {
      if (e instanceof SearchSkipped) {
        return fail(c, 429, 'Too many searches', e.message)
      }
      throw e
    }
  },
)
