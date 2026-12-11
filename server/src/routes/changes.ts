import { changesQuery, fileChangeQuery } from '@seti/shared'
import { Hono } from 'hono'
import { agentChanges, agentFileChange } from '../changes/agent-changes.js'
import { ok, valid } from '../http.js'

/** What an agent changed in its repositories against a base branch, read only. */
export const taskChangeRoutes = new Hono()
  .get('/:id/changes', valid('query', changesQuery), async (c) =>
    ok(c, await agentChanges(c.req.param('id'), c.req.valid('query'))),
  )
  .get('/:id/changes/file', valid('query', fileChangeQuery), async (c) =>
    ok(c, await agentFileChange(c.req.param('id'), c.req.valid('query'))),
  )
