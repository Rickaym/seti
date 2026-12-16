import { filePinInput, filePinParams } from '@seti/shared'
import { Hono } from 'hono'
import { listFilePins, markFilePinSeen, pinFile, unpinFile } from '../file-pins.js'
import { ok, valid, validJson } from '../http.js'

/** Files pinned at the top of an agent's Files, which the user, the EA and the agent change. */
export const filePinRoutes = new Hono()
  .get('/:id/file-pins', async (c) => ok(c, await listFilePins(c.req.param('id'))))
  .post('/:id/file-pins', validJson(filePinInput), async (c) =>
    ok(c, await pinFile(c.req.param('id'), c.req.valid('json'))),
  )
  .delete('/:id/file-pins/:pin', valid('param', filePinParams), async (c) => {
    const { id, pin } = c.req.valid('param')
    await unpinFile(id, pin)
    return ok(c, { unpinned: pin })
  })
  .post('/:id/file-pins/:pin/seen', valid('param', filePinParams), async (c) => {
    const { id, pin } = c.req.valid('param')
    return ok(c, { seen: await markFilePinSeen(id, pin) })
  })
