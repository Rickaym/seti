import { deskEnabledInput, deskInput, deskSubmissionInput, taskParams } from '@seti/shared'
import { Hono } from 'hono'
import { submitDesk } from '../desk-submissions.js'
import { getDesk, removeDesk, saveDesk, setDeskEnabled } from '../desks.js'
import { userAtSeti } from '../ea-guard.js'
import { ok, valid, validJson } from '../http.js'

/** Only a person signed in to Seti sends to a desk, refused before anything is read. */
const people = userAtSeti(
  'send to a desk; it reaches an agent through the group chat',
  'Only a person signed in to Seti sends to a desk',
)

/** An agent's desk: the form people will use it through and the owner's brief for it. */
export const deskRoutes = new Hono()
  .get('/:id/desk', valid('param', taskParams), async (c) => ok(c, await getDesk(c.req.valid('param').id)))
  .put('/:id/desk', valid('param', taskParams), validJson(deskInput), async (c) =>
    ok(c, await saveDesk(c.req.valid('param').id, c.req.valid('json'))),
  )
  .put('/:id/desk/enabled', valid('param', taskParams), validJson(deskEnabledInput), async (c) =>
    ok(c, await setDeskEnabled(c.req.valid('param').id, c.req.valid('json').enabled)),
  )
  .post('/:id/desk/submissions', people, valid('param', taskParams), validJson(deskSubmissionInput), async (c) =>
    ok(c, await submitDesk(c.req.valid('param').id, c.req.valid('json'))),
  )
  .delete('/:id/desk', valid('param', taskParams), async (c) => {
    await removeDesk(c.req.valid('param').id)
    return c.body(null, 204)
  })
