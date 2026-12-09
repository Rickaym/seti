import { cleanInput, dockerPruneInput, removeOrphansInput, storageScheduleInput } from '@seti/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import { pruneDocker } from '../docker-usage.js'
import { ok, valid, validJson } from '../http.js'
import { cleanAgent, planClean } from '../storage-clean.js'
import { removeOrphans } from '../storage-orphans.js'
import { forgetOrphanLooks, forgetStorage, storageOverview } from '../storage-overview.js'
import { updateStorageSchedule } from '../storage-schedule.js'
import { requireTask } from '../tasks.js'

const taskParam = z.object({ id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/) })

/** Sizes, Clean, orphans, Docker and the schedule; removals and the schedule are the user's. */
export const storageRoutes = new Hono()
  .get('/', async (c) => ok(c, await storageOverview()))
  .get('/agents/:id/clean', valid('param', taskParam), async (c) =>
    ok(c, (await planClean(await requireTask(c.req.valid('param').id))).plan),
  )
  .post('/agents/:id/clean', valid('param', taskParam), validJson(cleanInput), async (c) => {
    const task = await requireTask(c.req.valid('param').id)
    const result = await cleanAgent(task, { actor: 'user', dirs: c.req.valid('json').dirs })
    forgetStorage(task.id)
    return ok(c, result)
  })
  .post('/orphans/remove', validJson(removeOrphansInput), async (c) => {
    const result = await removeOrphans(c.req.valid('json').paths)
    forgetOrphanLooks(result.removed.map((removed) => removed.path))
    return ok(c, result)
  })
  .post('/docker/prune', validJson(dockerPruneInput), async (c) => ok(c, await pruneDocker()))
  .put('/schedule', validJson(storageScheduleInput), async (c) =>
    ok(c, await updateStorageSchedule(c.req.valid('json'))),
  )
