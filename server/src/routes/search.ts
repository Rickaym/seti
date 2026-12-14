import { conversationSearchQuery } from '@seti/shared'
import { Hono } from 'hono'
import { searchConversations } from '../conversation-search.js'
import { reachOnly, refuseMod } from '../ea-guard.js'
import { ok, valid } from '../http.js'

/** Search across every agent's conversation; an agent below Full searches only what it reaches. */
export const searchRoutes = new Hono().get('/', valid('query', conversationSearchQuery), async (c) => {
  refuseMod("search agents' conversations")
  const { q, cursor, related } = c.req.valid('query')
  return ok(c, await searchConversations({ q, cursor, related, reach: reachOnly() }))
})
