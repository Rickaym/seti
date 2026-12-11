import { Hono } from 'hono'
import { currentPublicHost } from '../access.js'
import { receiver } from '../channels/service.js'
import { fail, ok } from '../http.js'
import { clientKey } from '../rate-limit.js'

/** Webhook deliveries; each request proves itself with its channel's signature, not with Access. */
export const hookRoutes = new Hono()
  .use('*', async (c, next) => {
    await next()
    c.res.headers.set('Cache-Control', 'no-store')
  })
  .post('/:id', async (c) => {
    const client = clientKey(c, currentPublicHost() !== null)
    const result = await receiver.receive(c.req.param('id'), c.req.raw, client)
    if (result.retryAfterS !== undefined) {
      c.header('Retry-After', String(result.retryAfterS))
    }
    if (result.http >= 400) {
      return fail(c, result.http, result.status === 'not_found' ? 'Not found' : 'Refused', result.reason)
    }
    if (result.echo !== undefined) {
      return c.text(result.echo)
    }
    return ok(c, { status: result.status, reason: result.reason })
  })
  .all('*', (c) => fail(c, 404, 'Not found'))
