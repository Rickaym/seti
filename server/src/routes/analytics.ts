import { analyticsInput } from '@seti/shared'
import { Hono } from 'hono'
import { analyticsState, changeAnalytics, clearAnalytics } from '../analytics/settings.js'
import { notEa } from '../ea-guard.js'
import { ok, validJson } from '../http.js'

/** Settings, Analytics: a security setting only the user reads and changes (ANL-10). */
export const analyticsRoutes = new Hono()
  .use(notEa('see or change usage analytics'))
  .get('/', async (c) => ok(c, await analyticsState()))
  .put('/', validJson(analyticsInput), async (c) => ok(c, await changeAnalytics(c.req.valid('json'))))
  .delete('/events', async (c) => ok(c, await clearAnalytics()))
