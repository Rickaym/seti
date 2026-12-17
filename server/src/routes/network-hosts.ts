import { networkHostBody, networkHostCreate, networkHostParams } from '@seti/shared'
import { Hono } from 'hono'
import { eaReadOnly } from '../ea-guard.js'
import { ok, valid, validJson } from '../http.js'
import { createNetworkHost, deleteNetworkHost, networkHostsStatus, updateNetworkHost } from '../network-hosts.js'

/** Network hosts: the EA reads them; only the user adds, changes or removes one. */
export const networkHostRoutes = new Hono()
  .use('*', eaReadOnly('change network hosts'))
  .get('/', async (c) => ok(c, await networkHostsStatus()))
  .post('/', validJson(networkHostCreate), async (c) => {
    const { alias, ...host } = c.req.valid('json')
    return ok(c, await createNetworkHost(alias, host))
  })
  .put('/:alias', valid('param', networkHostParams), validJson(networkHostBody), async (c) =>
    ok(c, await updateNetworkHost(c.req.valid('param').alias, c.req.valid('json'))),
  )
  .delete('/:alias', valid('param', networkHostParams), async (c) =>
    ok(c, await deleteNetworkHost(c.req.valid('param').alias)),
  )
