import { summarizeCapabilities } from '@seti/shared'
import { Hono } from 'hono'
import { capabilityCache } from '../capabilities.js'
import { ok } from '../http.js'
import { scopeCwd } from '../mcp-actions.js'
import { withRecognised } from '../mcp-identity.js'
import { withoutGoneServers } from '../mcp-presence.js'
import { withSignIn } from '../mcp-sign-in.js'
import { withRuntimes } from '../runtimes/capabilities.js'

export const capabilityRoutes = new Hono()
  .get('/', async (c) => {
    const snapshot = await capabilityCache.get(scopeCwd())
    return ok(c, await withRecognised(withRuntimes(withSignIn(await withoutGoneServers(snapshot)))))
  })
  .get('/summary', async (c) => {
    const snapshot = capabilityCache.cached(scopeCwd())
    return ok(c, snapshot ? summarizeCapabilities(withSignIn(await withoutGoneServers(snapshot))) : null)
  })
  .post('/refresh', async (c) =>
    ok(c, await withRecognised(withRuntimes(withSignIn(await capabilityCache.refresh(scopeCwd()))))),
  )
