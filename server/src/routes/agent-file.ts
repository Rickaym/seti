import { importAgentFileInput, sessionParams } from '@seti/shared'
import { Hono, type MiddlewareHandler } from 'hono'
import { currentRequestSource } from '../access.js'
import { exportAgent } from '../agent-file/export.js'
import { importAgentFile } from '../agent-file/load.js'
import { refuseEa } from '../ea-guard.js'
import { fail, ok, valid, validJson } from '../http.js'
import { requireTask } from '../tasks.js'

/**
 * An agent file carries the user's conversation out of Seti, or a conversation from another
 * machine in: only the user does either, so the EA, agents, mods and devices are refused.
 */
const userOnly =
  (what: string): MiddlewareHandler =>
  async (c, next) => {
    const via = currentRequestSource()?.via
    if (via === 'ea') {
      return refuseEa(c, what)
    }
    if (via !== 'local' && via !== 'session' && via !== 'public') {
      return fail(c, 403, 'Forbidden', `Only the user can ${what}, in Seti`)
    }
    await next()
    return undefined
  }

/** Exports an agent to one file under /api/tasks. */
export const agentExportRoutes = new Hono()
  .use('/:id/export', userOnly('export an agent to a file'))
  .get('/:id/export', valid('param', sessionParams), async (c) => {
    const exported = await exportAgent(await requireTask(c.req.valid('param').id))
    return c.body(new Uint8Array(exported.body), 200, {
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="${exported.name}"`,
      'Content-Length': String(exported.body.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
  })

/** Loads an agent file the user uploaded as a new agent, under /api/sessions. */
export const agentImportRoutes = new Hono()
  .use('/import-file', userOnly('load an agent from a file'))
  .post('/import-file', validJson(importAgentFileInput), async (c) => ok(c, await importAgentFile(c.req.valid('json'))))
