import { deskInput } from '@seti/shared'
import { Hono } from 'hono'
import { getDesk, removeDesk, saveDesk } from '../desks.js'
import { ok, validJson } from '../http.js'

/** An agent's desk: the form people will use it through and the owner's brief for it. */
export const deskRoutes = new Hono()
  .get('/:id/desk', async (c) => ok(c, await getDesk(c.req.param('id'))))
  .put('/:id/desk', validJson(deskInput), async (c) => ok(c, await saveDesk(c.req.param('id'), c.req.valid('json'))))
  .delete('/:id/desk', async (c) => {
    await removeDesk(c.req.param('id'))
    return c.body(null, 204)
  })
