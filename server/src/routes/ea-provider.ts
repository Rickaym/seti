import { eaProviderInput } from '@seti/shared'
import { Hono } from 'hono'
import { credential } from '../credentials.js'
import { notEa } from '../ea-guard.js'
import { applyToEa, providerStatus, removeProvider, saveProvider, testProvider } from '../ea-provider.js'
import { ok, validJson } from '../http.js'
import { botOnly } from './ea-state.js'
import type { EaTarget } from './ea.js'

/** The EA's provider is a credential: the EA, agents and mods neither read nor change it. */
const userOnly = notEa("see or change the EA's provider or its key")

/** The EA's model provider and key, set by the user; the EA itself only asks to be sent it. */
export function eaProviderRoutes(url: string, token: string | null = credential('local-token-ea')): Hono {
  const target: EaTarget = { url, token }
  const app = new Hono()
  app
    .get('/provider', userOnly, async (c) => ok(c, await providerStatus()))
    .put('/provider', userOnly, validJson(eaProviderInput), async (c) =>
      ok(c, await saveProvider(c.req.valid('json'), target)),
    )
    .delete('/provider', userOnly, async (c) => ok(c, await removeProvider(target)))
    .post('/provider/test', userOnly, validJson(eaProviderInput), async (c) =>
      ok(c, await testProvider(c.req.valid('json'))),
    )
    .post('/provider/sync', botOnly, async (c) => ok(c, await applyToEa(target)))
  return app
}
