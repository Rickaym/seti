import {
  codexSettingsInput,
  loginNameInput,
  geminiSettingsInput,
  modelEndpointEdit,
  modelEndpointInput,
  runtimeFaults,
  type ModelEndpoint,
  type RuntimesStatus,
} from '@seti/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import { claudeStatus } from '../claude-status.js'
import { beginCodexLogin, cancelLogin } from '../codex-account.js'
import { changeLogin } from '../codex-logins.js'
import { codexStatus, retryCodex, updateCodexSettings } from '../codex-status.js'
import { startNote } from '../context-plan.js'
import { eaReadOnly } from '../ea-guard.js'
import { geminiStatus, retryGemini, updateGeminiSettings } from '../gemini-status.js'
import { ok, validJson, valid } from '../http.js'
import { editEndpoint } from '../model-endpoint-edit.js'
import { addEndpoint, listEndpoints, removeEndpoint } from '../model-endpoints.js'
import { runtimeOffers, runtimeProof, unprovenRuntimes } from '../runtime-offers.js'
import { runtimeCapabilities } from '../runtimes/capabilities.js'

/** The EA and mods may read where each runtime stands, never change it. */
const userOnly = eaReadOnly('change the runtime settings')

/** Each endpoint's line for a new agent when the user's instructions leave its model no room. */
function endpointNotes(endpoints: readonly ModelEndpoint[]): Record<string, string> {
  return Object.fromEntries(
    endpoints.flatMap((endpoint) => {
      const note = startNote(endpoint.context_k)
      return note === null ? [] : [[endpoint.name, note]]
    }),
  )
}

const loginParams = z.object({ id: z.uuid() })

export const runtimeRoutes = new Hono()
  .use('*', userOnly)
  .get('/', async (c) => {
    const [codex, gemini, endpoints] = await Promise.all([codexStatus(), geminiStatus(), listEndpoints()])
    return ok(c, {
      claude: await claudeStatus(),
      codex,
      gemini,
      offers: runtimeOffers(codex, gemini, endpoints),
      unproven: unprovenRuntimes(codex, gemini),
      failing: runtimeFaults({ codex, gemini }),
      proof: runtimeProof(),
      endpoints,
      endpoint_notes: endpointNotes(endpoints),
    } satisfies RuntimesStatus)
  })
  .get('/capabilities', (c) => ok(c, runtimeCapabilities()))
  .put('/codex', validJson(codexSettingsInput), async (c) => ok(c, await updateCodexSettings(c.req.valid('json'))))
  .post('/codex/login', validJson(loginNameInput), async (c) => {
    c.header('Cache-Control', 'no-store')
    return ok(c, await beginCodexLogin(c.req.valid('json').name))
  })
  .post('/codex/logins/:id/select', valid('param', loginParams), async (c) => {
    await changeLogin(c.req.valid('param').id, 'select')
    return ok(c, true)
  })
  .post('/codex/logins/:id/remove', valid('param', loginParams), async (c) => {
    await changeLogin(c.req.valid('param').id, 'remove')
    return ok(c, true)
  })
  .post('/codex/logins/:id/rename', valid('param', loginParams), validJson(loginNameInput), async (c) => {
    await changeLogin(c.req.valid('param').id, 'rename', c.req.valid('json').name)
    return ok(c, true)
  })
  .post('/codex/cancel', async (c) => {
    await cancelLogin()
    return ok(c, await codexStatus())
  })
  .post('/codex/retry', async (c) => ok(c, await retryCodex()))
  .put('/gemini', validJson(geminiSettingsInput), async (c) => ok(c, await updateGeminiSettings(c.req.valid('json'))))
  .post('/gemini/retry', async (c) => ok(c, await retryGemini()))
  .post('/endpoints', validJson(modelEndpointInput), async (c) => ok(c, await addEndpoint(c.req.valid('json'))))
  .put('/endpoints/:name', validJson(modelEndpointEdit), async (c) =>
    ok(c, await editEndpoint(c.req.param('name'), c.req.valid('json'))),
  )
  .delete('/endpoints/:name', async (c) => {
    await removeEndpoint(c.req.param('name'))
    return ok(c, { removed: true })
  })
