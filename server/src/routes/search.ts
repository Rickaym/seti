import { conversationSearchQuery } from '@seti/shared'
import { Hono } from 'hono'
import { searchConversations } from '../conversation-search.js'
import { userOnly } from '../ea-guard.js'
import { ok, valid } from '../http.js'

/** Search across every agent's conversation, the user's alone for now. */
export const searchRoutes = new Hono().get(
  '/',
  userOnly("search every agent's conversation"),
  valid('query', conversationSearchQuery),
  async (c) => {
    const { q, cursor, related } = c.req.valid('query')
    return ok(c, await searchConversations({ q, cursor, related }))
  },
)
