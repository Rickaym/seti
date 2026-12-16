import {
  backupFolderInput,
  cleanInput,
  dockerPruneInput,
  nightlyCleanToggle,
  removeOrphansInput,
  storageScheduleInput,
} from '@seti/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import { updateBackupFolder } from '../backup-folder.js'
import { backupHealth } from '../backup-health.js'
import { dockerUnusedNow, pruneListed } from '../docker-prune.js'
import { ok, valid, validJson } from '../http.js'
import { startOrphanRemoval } from '../orphan-removal.js'
import { cleanAgent, planClean } from '../storage-clean.js'
import { forgetOrphanLooks, forgetStorage, storageOverview } from '../storage-overview.js'
import { setAgentNightlyClean, setWorkspaceNightlyClean, updateStorageSchedule } from '../storage-schedule.js'
import { requireTask } from '../tasks.js'

const taskParam = z.object({ id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/) })

/** Sizes, Clean, orphans, Docker, backups, the schedule; removals and schedule are the user's. */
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
  .post('/orphans/remove', validJson(removeOrphansInput), (c) =>
    ok(c, startOrphanRemoval(c.req.valid('json').paths, forgetOrphanLooks)),
  )
  .get('/docker/unused', async (c) => ok(c, await dockerUnusedNow()))
  .post('/docker/prune', validJson(dockerPruneInput), async (c) => ok(c, await pruneListed(c.req.valid('json').images)))
  .put('/schedule', validJson(storageScheduleInput), async (c) =>
    ok(c, await updateStorageSchedule(c.req.valid('json'))),
  )
  .put('/agents/:id/nightly', valid('param', taskParam), validJson(nightlyCleanToggle), async (c) => {
    const task = await requireTask(c.req.valid('param').id)
    await setAgentNightlyClean(task, c.req.valid('json').on)
    forgetStorage(task.id)
    return ok(c, { on: c.req.valid('json').on })
  })
  .put('/workspaces/:id/nightly', valid('param', taskParam), validJson(nightlyCleanToggle), async (c) => {
    await setWorkspaceNightlyClean(c.req.valid('param').id, c.req.valid('json').on)
    return ok(c, { on: c.req.valid('json').on })
  })
  .get('/backup', async (c) => ok(c, await backupHealth()))
  .put('/backup', validJson(backupFolderInput), async (c) =>
    ok(c, await updateBackupFolder(c.req.valid('json').folder)),
  )
