import { deskInput, taskParams } from '@seti/shared'
import { Hono } from 'hono'
import { getDesk, removeDesk, saveDesk } from '../desks.js'
import { ok, valid, validJson } from '../http.js'

/** An agent's desk: the form people will use it through and the owner's brief for it. */
export const deskRoutes = new Hono()
  .get('/:id/desk', valid('param', taskParams), async (c) => ok(c, await getDesk(c.req.valid('param').id)))
  .put('/:id/desk', valid('param', taskParams), validJson(deskInput), async (c) =>
    ok(c, await saveDesk(c.req.valid('param').id, c.req.valid('json'))),
  )
  .delete('/:id/desk', valid('param', taskParams), async (c) => {
    await removeDesk(c.req.valid('param').id)
    return c.body(null, 204)
  })
