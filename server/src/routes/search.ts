import { conversationSearchQuery, searchEmbedderInput } from '@seti/shared'
import { Hono, type MiddlewareHandler } from 'hono'
import { needsOrigin } from '../access.js'
import { searchConversations } from '../conversation-search.js'
import { userOnly } from '../ea-guard.js'
import { applyEmbedder } from '../ea-index-pass.js'
import { fail, ok, valid, validJson } from '../http.js'
import { embedderStatus, removeEmbedder, saveEmbedder, testEmbedder } from '../search-embedder.js'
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

/** The embeddings endpoint is a credential: the EA, agents and mods neither read nor change it. */
const embedderGuard = userOnly("see or change search's embeddings endpoint or its key")

/** Search across every agent's conversation, the user's alone for now, and its endpoint. */
export const searchRoutes = new Hono()
  .get('/embedder', embedderGuard, async (c) => ok(c, await embedderStatus()))
  .put('/embedder', embedderGuard, validJson(searchEmbedderInput), async (c) =>
    ok(c, await saveEmbedder(c.req.valid('json'), async () => applyEmbedder())),
  )
  .delete('/embedder', embedderGuard, async (c) => ok(c, await removeEmbedder(async () => applyEmbedder())))
  .post('/embedder/test', embedderGuard, validJson(searchEmbedderInput), async (c) =>
    ok(c, await testEmbedder(c.req.valid('json'))),
  )
  .get(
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
