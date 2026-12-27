import {
  integrationOwnerInput,
  integrationRuntimeInput,
  mcpAuthCompleteInput,
  mcpClientSecretInput,
  mcpConnectorQuery,
  mcpDefaultInput,
  mcpDefaultParams,
  mcpHostInput,
  mcpMarkInput,
  mcpServerInput,
  mcpSignInInput,
  mcpServerNameParam,
  mcpServerRemoveQuery,
  signInResultParams,
} from '@seti/shared'
import { Hono } from 'hono'
import { currentPublicHost, servedOrigin } from '../access.js'
import { PUBLIC_ACCESS } from '../config.js'
import { fromEa, notEa, refuseEa, userOnly } from '../ea-guard.js'
import { errorText } from '../error-text.js'
import { ok, valid, validJson } from '../http.js'
import { integrationDependencies } from '../integration-dependencies.js'
import { setIntegrationOwner, setIntegrationRuntime } from '../integration-registry.js'
import { integrationStatus } from '../integration-status.js'
import {
  addMcpServer,
  auditMcp,
  cancelMcpSignIn,
  reconnectMcpServer,
  removeMcpServer,
  setMcpClientSecret,
  startMcpSignIn,
} from '../mcp-actions.js'
import { mcpAuth } from '../mcp-auth.js'
import { callbackAddress } from '../mcp-callback-address.js'
import { listConnectors } from '../mcp-connectors.js'
import { mcpCallback, signInResult } from '../mcp-direct-callback.js'
import { setHostServer } from '../mcp-host.js'
import { clearMark, markStates, setMark } from '../mcp-marks.js'
import { mcpCatalog, setMcpDefault } from '../mcp-selection.js'
import { noteSignedIn } from '../mcp-session-status.js'
import { requireUserConsent } from '../mods/consent-guard.js'

const failureText = (e: unknown) => errorText(e)

export const mcpRoutes = new Hono()
  .put(
    '/integration-owner/:name',
    userOnly('change integration management'),
    valid('param', mcpDefaultParams),
    validJson(integrationOwnerInput),
    async (c) => ok(c, await setIntegrationOwner(c.req.valid('param').name, c.req.valid('json'))),
  )
  .put(
    '/integration-runtime/:name',
    userOnly('switch integration tools'),
    valid('param', mcpDefaultParams),
    validJson(integrationRuntimeInput),
    async (c) => {
      await requireUserConsent({ stepUp: true })
      return ok(c, await setIntegrationRuntime(c.req.valid('param').name, c.req.valid('json')))
    },
  )
  .get('/integration-status', userOnly('check messaging integrations'), async (c) => ok(c, await integrationStatus()))
  .get('/integration-dependencies', userOnly('review integration access'), async (c) => {
    const status = await integrationStatus()
    return ok(c, await Promise.all(status.map(integrationDependencies)))
  })
  .get('/selection', async (c) => ok(c, await mcpCatalog()))
  .get('/connectors', valid('query', mcpConnectorQuery), async (c) => {
    const { q, cursor } = c.req.valid('query')
    return ok(c, await listConnectors(q, cursor))
  })
  .put('/defaults/:name', valid('param', mcpDefaultParams), validJson(mcpDefaultInput), async (c) =>
    ok(c, await setMcpDefault(c.req.valid('param').name, c.req.valid('json').enabled)),
  )
  .put(
    '/host/:name',
    notEa('choose whether an MCP server runs on the host'),
    valid('param', mcpDefaultParams),
    validJson(mcpHostInput),
    async (c) => {
      await setHostServer(c.req.valid('param').name, c.req.valid('json').on)
      return ok(c, await mcpCatalog(false))
    },
  )
  .get('/marks', notEa('read the MCP servers you treat as messaging services'), async (c) => ok(c, await markStates()))
  .put(
    '/marks/:name',
    notEa('treat an MCP server as a messaging service'),
    valid('param', mcpDefaultParams),
    validJson(mcpMarkInput),
    async (c) => ok(c, await setMark(c.req.valid('param').name, c.req.valid('json'))),
  )
  .delete(
    '/marks/:name',
    notEa('treat an MCP server as a messaging service'),
    valid('param', mcpDefaultParams),
    async (c) => ok(c, await clearMark(c.req.valid('param').name)),
  )
  .post('/servers', validJson(mcpServerInput), async (c) => {
    const input = c.req.valid('json')
    if (fromEa() && (input.transport === 'stdio' || input.headers.length > 0 || input.oauth !== undefined)) {
      return refuseEa(c, 'add a server that runs a command or takes credential headers or an OAuth client')
    }
    return ok(c, await addMcpServer(input))
  })
  .delete('/servers/:name', valid('param', mcpServerNameParam), valid('query', mcpServerRemoveQuery), async (c) => {
    return ok(c, await removeMcpServer(c.req.valid('param').name, c.req.valid('query').scope))
  })
  .get('/auth/callback', mcpCallback)
  .post('/auth/result/:id', userOnly('read how a sign-in ended'), valid('param', signInResultParams), (c) =>
    signInResult(c, c.req.valid('param').id),
  )
  .get('/auth/address', (c) => ok(c, callbackAddress(servedOrigin(c), currentPublicHost(), PUBLIC_ACCESS)))
  .post('/auth/:session_id/complete', notEa('finish an OAuth sign-in'), validJson(mcpAuthCompleteInput), async (c) => {
    const id = c.req.param('session_id')
    const server = mcpAuth.serverOf(id)
    try {
      const done = await mcpAuth.complete(id, c.req.valid('json').callback_url)
      await auditMcp('mcp.signin_completed', done.server, `Signed in to MCP server ${done.server}`)
      noteSignedIn()
      return ok(c, done)
    } catch (e) {
      const name = server ?? 'unknown server'
      await auditMcp('mcp.signin_failed', server, `Sign-in to ${name} failed: ${failureText(e)}`)
      throw e
    }
  })
  .delete('/auth/:session_id', async (c) => {
    await cancelMcpSignIn(c.req.param('session_id'))
    return c.body(null, 204)
  })
  .post('/:server/auth/start', validJson(mcpSignInInput), async (c) => {
    const { task_id, return_to, paste } = c.req.valid('json')
    const address = callbackAddress(c.req.header('origin') ?? null, currentPublicHost(), PUBLIC_ACCESS)
    const options = {
      address,
      ...(return_to === undefined ? {} : { returnTo: return_to }),
      ...(paste === true ? { paste } : {}),
    }
    return ok(c, await startMcpSignIn(c.req.param('server'), task_id, options))
  })
  .put(
    '/:server/client-secret',
    notEa("set an MCP server's client secret"),
    validJson(mcpClientSecretInput),
    async (c) => {
      return ok(c, await setMcpClientSecret(c.req.param('server'), c.req.valid('json').client_secret))
    },
  )
  .post('/:server/reconnect', async (c) => ok(c, await reconnectMcpServer(c.req.param('server'))))
