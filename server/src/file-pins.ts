import fs from 'node:fs'
import path from 'node:path'
import { FILE_PINS_MAX, type FilePin, type FilePinInput, type FilePins } from '@seti/shared'
import { currentRequestSource } from './access.js'
import { audit } from './audit.js'
import { now } from './db.js'
import { HttpError } from './http.js'
import { filePins, type FilePinRow } from './store/file-pins.js'
import { taskFileContext } from './task-file-context.js'
import { locate, type FileContext } from './task-files.js'

/** An agent's seti tools pin and unpin the agent's own files only, at any Seti control level. */
function refuseOtherAgentsFiles(taskId: string): void {
  const source = currentRequestSource()
  if (source?.via === 'agent' && source.taskId !== taskId) {
    throw new HttpError(403, "Agents pin and unpin only their own files, never another agent's")
  }
}

/** The pinned file's stat when Files may still show it as a regular file, else null. */
function statOf(files: FileContext, row: FilePinRow): fs.Stats | null {
  try {
    const at = locate(files, row.root, row.path, { dotfiles: true })
    const stat = at.real === null ? undefined : fs.statSync(at.real, { throwIfNoEntry: false })
    return stat?.isFile() === true ? stat : null
  } catch (e) {
    if (e instanceof HttpError) {
      return null
    }
    throw e
  }
}

function viewOf(files: FileContext, row: FilePinRow): FilePin {
  const stat = statOf(files, row)
  const mtime = stat === null ? null : stat.mtime.toISOString()
  const folder = path.posix.dirname(row.path)
  return {
    id: row.id,
    root: row.root,
    root_label: files.roots.find((root) => root.id === row.root)?.label ?? row.root,
    path: row.path,
    name: path.posix.basename(row.path),
    folder: folder === '.' ? '' : folder,
    missing: stat === null,
    size: stat === null ? null : stat.size,
    mtime,
    changed: mtime !== null && mtime > row.seen_at,
    pinned_at: row.pinned_at,
  }
}

/** The agent's pinned files in the order they were pinned, each with its state on disk now. */
export async function listFilePins(taskId: string): Promise<FilePins> {
  const files = await taskFileContext(taskId)
  const rows = await filePins.of(taskId)
  return { pins: rows.map((row) => viewOf(files, row)), max: FILE_PINS_MAX }
}

/** Pins a file the agent's Files can show; pinning one again returns the pin it has. */
export async function pinFile(taskId: string, input: FilePinInput): Promise<FilePin> {
  refuseOtherAgentsFiles(taskId)
  const files = await taskFileContext(taskId)
  const at = locate(files, input.root, input.path, { dotfiles: true })
  if (at.real === null || !fs.statSync(at.real).isFile()) {
    throw new HttpError(400, `${at.rel === '' ? at.root.label : at.rel} is a folder; only files are pinned`)
  }
  const pinned = await filePins.at(taskId, at.root.id, at.rel)
  if (pinned !== undefined) {
    return viewOf(files, pinned)
  }
  const row = await filePins.add({ task_id: taskId, root: at.root.id, path: at.rel, at: now() }, FILE_PINS_MAX)
  if (row === undefined) {
    const raced = await filePins.at(taskId, at.root.id, at.rel)
    if (raced !== undefined) {
      return viewOf(files, raced)
    }
    throw new HttpError(409, `${String(FILE_PINS_MAX)} files are pinned, the most an agent keeps; unpin one first`)
  }
  const { title } = files.task
  await audit.record({
    actor: 'user',
    kind: 'task.file_pinned',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Pinned ${at.rel} in ${at.root.label} of task "${title}"`,
    detail: { title, root: at.root.id, path: at.rel },
  })
  return viewOf(files, row)
}

/** Unpins one of the agent's pinned files, missing or not. */
export async function unpinFile(taskId: string, id: number): Promise<void> {
  refuseOtherAgentsFiles(taskId)
  const files = await taskFileContext(taskId)
  const row = await filePins.get(taskId, id)
  if (row === undefined || !(await filePins.remove(taskId, id))) {
    throw new HttpError(404, 'That file is not pinned')
  }
  const { title } = files.task
  const label = files.roots.find((root) => root.id === row.root)?.label ?? row.root
  await audit.record({
    actor: 'user',
    kind: 'task.file_unpinned',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Unpinned ${row.path} in ${label} of task "${title}"`,
    detail: { title, root: row.root, path: row.path },
  })
}

/** Marks a pinned file opened now, clearing its changed mark; false once it is no longer pinned. */
export const markFilePinSeen = async (taskId: string, id: number): Promise<boolean> => filePins.seen(taskId, id, now())
