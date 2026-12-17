import { importAgentFileInput, sessionParams } from '@seti/shared'
import { Hono } from 'hono'
import { exportAgent, exportDeps } from '../agent-file/export.js'
import { importAgentFile } from '../agent-file/load.js'
import { userAtSeti } from '../ea-guard.js'
import { ok, valid, validJson } from '../http.js'
import { sameOriginOnly } from '../same-origin.js'
import { requireTask } from '../tasks.js'

/**
 * An agent file carries the user's conversation out of Seti, or a conversation from another
 * machine in: only the user does either, so the EA, agents, mods and devices are refused. Export
 * is a GET a cookie can ride, so only Seti's own page may start it.
 */
const exportGuard = userAtSeti('export an agent to a file', 'Only the user exports an agent, in Seti')
const importGuard = userAtSeti('load an agent from a file', 'Only the user loads an agent file, in Seti')

/** Exports an agent to one file under /api/tasks. */
export const agentExportRoutes = new Hono()
  .use('/:id/export', exportGuard, sameOriginOnly("Export answers only Seti's own page"))
  .get('/:id/export', valid('param', sessionParams), async (c) => {
    const exported = await exportAgent(await requireTask(c.req.valid('param').id), exportDeps, c.req.raw.signal)
    return c.body(new Uint8Array(exported.body), 200, {
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="${exported.name}"`,
      'Content-Length': String(exported.body.length),
      'Cache-Control': 'no-store',
      'X-Seti-Agent-File-Part': exported.part,
      'X-Content-Type-Options': 'nosniff',
    })
  })

/** Loads an agent file the user uploaded as a new agent, under /api/sessions. */
export const agentImportRoutes = new Hono()
  .use('/import-file', importGuard)
  .post('/import-file', validJson(importAgentFileInput), async (c) => ok(c, await importAgentFile(c.req.valid('json'))))
