import { taskFolderInput, taskFolderQuery } from '@seti/shared'
import { Hono } from 'hono'
import { ok, valid, validJson } from '../http.js'
import { addTaskFolder, removeTaskFolder } from '../task-folders.js'
import { requireTask } from '../tasks.js'

/** The folders the user gives an agent besides its working folder; the EA and agents are refused. */
export const taskFolderRoutes = new Hono()
  .post('/:id/folders', validJson(taskFolderInput), async (c) => {
    const task = await requireTask(c.req.param('id'))
    await addTaskFolder(task, c.req.valid('json'))
    return ok(c, await requireTask(task.id))
  })
  .delete('/:id/folders', valid('query', taskFolderQuery), async (c) => {
    const task = await requireTask(c.req.param('id'))
    await removeTaskFolder(task, c.req.valid('query').path)
    return ok(c, await requireTask(task.id))
  })
