import { analyticsInput, BROWSER_BATCH_BYTES, browserEventsInput } from '@seti/shared'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { browserRecording, recordBrowserEvents } from '../analytics/browser.js'
import { analyticsState, changeAnalytics, clearAnalytics } from '../analytics/settings.js'
import { notEa } from '../ea-guard.js'
import { fail, ok, validJson } from '../http.js'

const reportLimit = bodyLimit({
  maxSize: BROWSER_BATCH_BYTES,
  onError: (c) => fail(c, 413, 'Request too large', 'A usage report is limited to 32 KB'),
})

/** Settings, Analytics and the client's reports: the user's alone (ANL-1, ANL-10). */
export const analyticsRoutes = new Hono()
  .use(notEa('see or change usage analytics'))
  .get('/', async (c) => ok(c, await analyticsState()))
  .put('/', validJson(analyticsInput), async (c) => ok(c, await changeAnalytics(c.req.valid('json'))))
  .delete('/events', async (c) => ok(c, await clearAnalytics()))
  .get('/recording', (c) => ok(c, browserRecording()))
  .post('/events', reportLimit, validJson(browserEventsInput), (c) => ok(c, recordBrowserEvents(c.req.valid('json'))))
