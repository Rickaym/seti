import { deskEnabledInput, deskInput, taskParams } from '@seti/shared'
import { Hono } from 'hono'
import { getDesk, removeDesk, saveDesk, setDeskEnabled } from '../desks.js'
import { ok, valid, validJson } from '../http.js'

/** An agent's desk: the form people will use it through and the owner's brief for it. */
export const deskRoutes = new Hono()
  .get('/:id/desk', valid('param', taskParams), async (c) => ok(c, await getDesk(c.req.valid('param').id)))
  .put('/:id/desk', valid('param', taskParams), validJson(deskInput), async (c) =>
    ok(c, await saveDesk(c.req.valid('param').id, c.req.valid('json'))),
  )
  .put('/:id/desk/enabled', valid('param', taskParams), validJson(deskEnabledInput), async (c) =>
    ok(c, await setDeskEnabled(c.req.valid('param').id, c.req.valid('json').enabled)),
  )
  .delete('/:id/desk', valid('param', taskParams), async (c) => {
    await removeDesk(c.req.valid('param').id)
    return c.body(null, 204)
  })
