import {
  connectionCreateInput,
  connectionInput,
  connectionParams,
  connectionProfilesInput,
  connectionSlotParams,
  connectionTemplateInput,
  connectionValueInput,
} from '@seti/shared'
import { Hono } from 'hono'
import { connectionsReachAgents } from '../connection-reach.js'
import { createFromTemplate } from '../connection-templates.js'
import {
  clearConnectionValue,
  createConnection,
  deleteConnection,
  getConnection,
  listConnections,
  setConnectionProfiles,
  setConnectionValue,
  testConnectionMint,
  updateConnection,
} from '../connections.js'
import { notEa } from '../ea-guard.js'
import { ok, valid, validJson } from '../http.js'
import { settleConnection } from '../key-requests.js'

const validId = valid('param', connectionParams)
const validSlot = valid('param', connectionSlotParams)

/** The credentials that carry a connection now, whose agents' proxies a change must reach. */
const carriersOf = async (id: string) => (await getConnection(id)).profiles.map((profile) => profile.id)

/** Runs a change of a connection, then hands it to the agents that carried or now carry it. */
async function reaching<T>(id: string, change: () => Promise<T>): Promise<T> {
  const before = await carriersOf(id)
  const done = await change()
  const after = await carriersOf(id).catch(() => [])
  await connectionsReachAgents([...before, ...after])
  return done
}

/** Connections: settings in and out, values in only. The EA reaches none of it. */
export const connectionRoutes = new Hono()
  .use('*', notEa('see or change connections or their values'))
  .get('/', async (c) => ok(c, await listConnections()))
  .post('/', validJson(connectionCreateInput), async (c) =>
    ok(c, await settleConnection(await createConnection(c.req.valid('json')))),
  )
  .post('/from-template', validJson(connectionTemplateInput), async (c) => {
    const made = await createFromTemplate(c.req.valid('json'))
    return ok(c, await Promise.all(made.map(settleConnection)))
  })
  .get('/:id', validId, async (c) => ok(c, await getConnection(c.req.valid('param').id)))
  .put('/:id', validId, validJson(connectionInput), async (c) => {
    const { id } = c.req.valid('param')
    return ok(c, await reaching(id, async () => settleConnection(await updateConnection(id, c.req.valid('json')))))
  })
  .delete('/:id', validId, async (c) => {
    const { id } = c.req.valid('param')
    await reaching(id, async () => deleteConnection(id))
    return c.body(null, 204)
  })
  .put('/:id/values/:slot', validSlot, validJson(connectionValueInput), async (c) => {
    const { id, slot } = c.req.valid('param')
    return ok(c, await setConnectionValue(id, slot, c.req.valid('json').value))
  })
  .delete('/:id/values/:slot', validSlot, async (c) => {
    const { id, slot } = c.req.valid('param')
    return ok(c, await clearConnectionValue(id, slot))
  })
  .put('/:id/credentials', validId, validJson(connectionProfilesInput), async (c) => {
    const { id } = c.req.valid('param')
    const { profile_ids } = c.req.valid('json')
    return ok(c, await reaching(id, async () => settleConnection(await setConnectionProfiles(id, profile_ids))))
  })
  .post('/:id/test', validId, async (c) => ok(c, await testConnectionMint(c.req.valid('param').id)))
