import {
  dreamLogQuery,
  dreamNowInput,
  dreamSettingsInput,
  dreamToggle,
  frictionQuery,
  noteCleanupInput,
} from '@seti/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import { cleanAllNotes } from '../dreams/clean-notes.js'
import { undoTidy } from '../dreams/config-undo.js'
import { dreamLog } from '../dreams/log.js'
import { dreamNight } from '../dreams/nights.js'
import { dreamNow } from '../dreams/now.js'
import { setTaskDreaming, setWorkspaceDreaming, updateDreamSettings } from '../dreams/settings.js'
import { emptyTrash, restoreFromTrash } from '../dreams/trash.js'
import { frictionFor } from '../friction/job.js'
import { ok, valid, validJson } from '../http.js'
import { dreamOptOuts, dreamSettings } from '../store/dream-nights.js'
import { dreamCleanups, trashItems } from '../store/dream-proposals.js'
import { dreamTidies } from '../store/dream-tidies.js'
import { dreamRuns } from '../store/dreams.js'
import { requireTask } from '../tasks.js'

const LISTED = 14

const nightQuery = z.strictObject({ night: z.iso.date().optional() })
const idParam = z.strictObject({ id: z.coerce.number().int().positive() })
const taskQuery = z.strictObject({ task: z.string().min(1).max(64) })

export const taskDreamRoutes = new Hono()
  .get('/:id/dreams', async (c) => ok(c, await dreamRuns.forTask((await requireTask(c.req.param('id'))).id, LISTED)))
  .put('/:id/dreaming', validJson(dreamToggle), async (c) => {
    const { on } = c.req.valid('json')
    await setTaskDreaming(await requireTask(c.req.param('id')), on)
    return ok(c, { on })
  })

export const workspaceDreamRoutes = new Hono().put('/:id/dreaming', validJson(dreamToggle), async (c) => {
  const { on } = c.req.valid('json')
  await setWorkspaceDreaming(c.req.param('id'), on)
  return ok(c, { on })
})

export const dreamRoutes = new Hono()
  .get('/', valid('query', nightQuery), async (c) => ok(c, await dreamNight(c.req.valid('query').night)))
  .get('/settings', async (c) => ok(c, await dreamSettings.get()))
  .put('/settings', validJson(dreamSettingsInput), async (c) => ok(c, await updateDreamSettings(c.req.valid('json'))))
  .get('/log', valid('query', dreamLogQuery), async (c) => ok(c, await dreamLog(c.req.valid('query').days)))
  .post('/now', validJson(dreamNowInput), async (c) => ok(c, await dreamNow()))
  .post('/notes/clean', validJson(noteCleanupInput), async (c) => ok(c, await cleanAllNotes()))
  .get('/friction', valid('query', frictionQuery), async (c) => {
    const { task, days } = c.req.valid('query')
    return ok(c, await frictionFor(days, task === undefined ? undefined : (await requireTask(task)).id))
  })
  .get('/cleanups', valid('query', taskQuery), async (c) =>
    ok(c, await dreamCleanups.ofTask((await requireTask(c.req.valid('query').task)).id, LISTED)),
  )
  .get('/tidies', valid('query', taskQuery), async (c) =>
    ok(c, await dreamTidies.forTask((await requireTask(c.req.valid('query').task)).id, LISTED)),
  )
  .post('/tidies/:id/undo', valid('param', idParam), async (c) => ok(c, await undoTidy(c.req.valid('param').id)))
  .get('/off', async (c) => {
    const off = await dreamOptOuts.get()
    return ok(c, { tasks: [...off.tasks], workspaces: [...off.workspaces] })
  })

export const trashRoutes = new Hono()
  .get('/', async (c) => ok(c, await trashItems.list()))
  .post('/:id/restore', valid('param', idParam), async (c) => ok(c, await restoreFromTrash(c.req.valid('param').id)))
  .delete('/', async (c) => ok(c, await emptyTrash()))
