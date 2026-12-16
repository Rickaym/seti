import os from 'node:os'
import path from 'node:path'
import { FILE_PINS_MAX, type FilePin, type Task } from '@seti/shared'
import { z } from 'zod'
import { lexicalPath } from '../file-handoff.js'
import { listFilePins, pinFile, unpinFile } from '../file-pins.js'
import { HttpError } from '../http.js'
import { taskFileContext } from '../task-file-context.js'
import { resolvePath } from '../task-files-list.js'

/** pin_agent's argument that pins one of the agent's files instead of the agent. */
export const FILE_PIN_ARG = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .optional()
  .describe(
    `Instead, pin or unpin this file of the agent at the top of its Files, where the user finds it at once: absolute, or relative to its working directory. At most ${String(FILE_PINS_MAX)} files; get_task with files lists them. An agent pins only its own files.`,
  )

/** The pin of the file `raw` names, by its root's path, so a file gone from disk still matches. */
async function pinNamed(task: Task, raw: string): Promise<FilePin | undefined> {
  const [files, { pins }] = await Promise.all([taskFileContext(task.id), listFilePins(task.id)])
  const wanted = lexicalPath(raw, task)
  return pins.find((pin) => {
    const root = files.roots.find((entry) => entry.id === pin.root)
    const bases = root === undefined ? [] : [root.path, root.real ?? root.path]
    return bases.some((base) => path.join(base, pin.path) === wanted) || pin.path === raw
  })
}

/** Pins or unpins one file of the agent, which the agent names as it sees it. */
export async function pinAgentFile(task: Task, raw: string, pinned: boolean): Promise<unknown> {
  if (!pinned) {
    const pin = await pinNamed(task, raw)
    if (pin === undefined) {
      throw new HttpError(404, `${raw} is not pinned`)
    }
    await unpinFile(task.id, pin.id)
    return { unpinned: pin.path, root: pin.root_label }
  }
  const found = resolvePath(await taskFileContext(task.id), lexicalPath(raw, task), os.homedir())
  if (found === null) {
    throw new HttpError(404, `${raw} is not a file the agent's Files shows`)
  }
  const pin = await pinFile(task.id, { root: found.root, path: found.path })
  return { pinned: pin.path, root: pin.root_label }
}
