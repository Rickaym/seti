import { acknowledgeInput, ackParams, requestListQuery } from '@seti/shared'
import { Hono } from 'hono'
import { ok, valid, validJson } from '../http.js'
import { userPendingRequests } from '../pending-requests.js'
import { retryAck } from '../request-ack-retry.js'
import { acknowledgeAcks, listAcks } from '../request-acks.js'

/**
 * Every request that waits on the user, under /api/requests. It only lists them: each kind is
 * answered on its own route, where access, tool calls, plans and notes stay the user's. Beside
 * them wait the requests Seti answered for the user, to acknowledge, which allows nothing.
 */
export const requestRoutes = new Hono()
  .get('/', valid('query', requestListQuery), async (c) =>
    ok(c, await userPendingRequests(c.req.valid('query').task_id)),
  )
  .get('/acks', valid('query', requestListQuery), async (c) => ok(c, await listAcks(c.req.valid('query').task_id)))
  .post('/acks/acknowledge', validJson(acknowledgeInput), async (c) =>
    ok(c, await acknowledgeAcks(c.req.valid('json'))),
  )
  .post('/acks/:id/retry', valid('param', ackParams), async (c) => ok(c, await retryAck(c.req.valid('param').id)))
