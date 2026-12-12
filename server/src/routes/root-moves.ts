import { Hono } from 'hono'
import { z } from 'zod'
import { ok, valid } from '../http.js'
import { operatorChecks, operatorMove, operatorUndo, operatorVerify } from '../root-move-operator.js'

const taskId = z.string().regex(/^[A-Za-z0-9-]{1,64}$/)
const taskParam = z.object({ id: taskId })
const checksQuery = z.object({ task_id: taskId.optional(), detail: z.enum(['true', 'false']).optional() })
const moveQuery = z.object({ recreate_containers: z.enum(['true', 'false']).optional() })

/**
 * The operator's moves of agents into roots: a dry run, a move, an undo and a check of one agent.
 * Every handler refuses the EA and agents, since moving an agent's folders is the user's call.
 */
export const rootMoveRoutes = new Hono()
  .get('/', valid('query', checksQuery), async (c) => {
    const query = c.req.valid('query')
    return ok(c, await operatorChecks(query.task_id ?? null, query.detail === 'true'))
  })
  .post('/:id/move', valid('param', taskParam), valid('query', moveQuery), async (c) => {
    const recreate = c.req.valid('query').recreate_containers === 'true'
    return ok(c, await operatorMove(c.req.valid('param').id, recreate))
  })
  .post('/:id/undo', valid('param', taskParam), async (c) => ok(c, await operatorUndo(c.req.valid('param').id)))
  .post('/:id/verify', valid('param', taskParam), async (c) => ok(c, await operatorVerify(c.req.valid('param').id)))
