import { reachQuery } from '@seti/shared'
import { Hono } from 'hono'
import { ok, valid } from '../http.js'
import { agentReach } from '../reach.js'
import { requireTask } from '../tasks.js'

/** What one agent can reach and why not; a read the user, the EA and the agent itself make. */
export const taskReachRoutes = new Hono().get('/:id/reach', valid('query', reachQuery), async (c) =>
  ok(c, await agentReach(await requireTask(c.req.param('id')), c.req.valid('query').days)),
)
