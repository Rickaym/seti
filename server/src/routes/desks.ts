import { DESK_SUBMISSION_LIMITS, deskEnabledInput, deskInput, deskSubmissionInput, taskParams } from '@seti/shared'
import { type MiddlewareHandler, Hono } from 'hono'
import { currentPublicHost } from '../access.js'
import { submitDesk } from '../desk-submissions.js'
import { getThread, listDesks } from '../desk-thread.js'
import { getDesk, removeDesk, saveDesk, setDeskEnabled } from '../desks.js'
import { userAtSeti } from '../ea-guard.js'
import { fail, ok, valid, validJson } from '../http.js'
import { clientKey, rateLimiter } from '../rate-limit.js'

/** Only a person signed in to Seti sends to a desk, refused before anything is read. */
const people = userAtSeti(
  'send to a desk; it reaches an agent through the group chat',
  'Only a person signed in to Seti sends to a desk',
)

const perClient = rateLimiter(DESK_SUBMISSION_LIMITS.clientMinute, 60_000)

/** Every send to a desk counts against its client's minute, refused ones included. */
const paced: MiddlewareHandler = async (c, next) => {
  if (!perClient.take(clientKey(c, currentPublicHost() !== null))) {
    return fail(c, 429, 'Too many sends', 'Too many sends to desks from here; try again in a minute')
  }
  await next()
  return undefined
}

/** An agent's desk: the form people will use it through and the owner's brief for it. */
export const deskRoutes = new Hono()
  .get('/:id/desk', valid('param', taskParams), async (c) => ok(c, await getDesk(c.req.valid('param').id)))
  .put('/:id/desk', valid('param', taskParams), validJson(deskInput), async (c) =>
    ok(c, await saveDesk(c.req.valid('param').id, c.req.valid('json'))),
  )
  .put('/:id/desk/enabled', valid('param', taskParams), validJson(deskEnabledInput), async (c) =>
    ok(c, await setDeskEnabled(c.req.valid('param').id, c.req.valid('json').enabled)),
  )
  .post('/:id/desk/submissions', paced, people, valid('param', taskParams), validJson(deskSubmissionInput), async (c) =>
    ok(c, await submitDesk(c.req.valid('param').id, c.req.valid('json'))),
  )
  .get('/:id/desk/thread', valid('param', taskParams), async (c) => ok(c, await getThread(c.req.valid('param').id)))
  .delete('/:id/desk', valid('param', taskParams), async (c) => {
    await removeDesk(c.req.valid('param').id)
    return c.body(null, 204)
  })

/** The desks that are on, as the Desks list shows them. */
export const deskListRoutes = new Hono().get('/', async (c) => ok(c, await listDesks()))
