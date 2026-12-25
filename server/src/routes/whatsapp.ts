import { mcpServerNameParam } from '@seti/shared'
import { Hono } from 'hono'
import { userOnly } from '../ea-guard.js'
import { ok, valid } from '../http.js'
import { requireUserConsent } from '../mods/consent-guard.js'
import { bridgeConnection } from '../whatsapp/bridge.js'
import { installedClient } from '../whatsapp/local-install.js'

const operator = userOnly('manage a linked WhatsApp device')
const server = valid('param', mcpServerNameParam)

/** Status may include a linking secret. Require an uncached operator action. */
export const whatsappRoutes = new Hono()
  .get('/installed-client', operator, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return ok(c, { client: await installedClient() })
  })
  .get('/:name/health', operator, server, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    await requireUserConsent({ stepUp: false })
    const { connected, paired, outdated } = await bridgeConnection(c.req.valid('param').name, false)
    return ok(c, { connected, paired, outdated, checked_at: new Date().toISOString() })
  })
  .use('*', operator, async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await requireUserConsent({ stepUp: true })
    await next()
  })
  .post('/:name/connection', server, async (c) => ok(c, await bridgeConnection(c.req.valid('param').name, false)))
  .post('/:name/reconnect', server, async (c) => ok(c, await bridgeConnection(c.req.valid('param').name, true)))
