import { FOLDER_DEPTH, folderNames, renamedFolder, type FolderRenameResult, type Task } from '@seti/shared'
import { audit } from './audit.js'
import { HttpError } from './http.js'
import { listFolders } from './store/list-folders.js'
import { requireWorkspace } from './workspaces.js'

/** Puts the agent in a list folder of its workspace, or takes it out with null. */
export async function setTaskFolder(task: Task, folder: string | null): Promise<void> {
  if (task.folder === folder) {
    return
  }
  await listFolders.set(task.id, folder)
  await audit.record({
    actor: 'user',
    kind: 'task.folder_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary:
      folder === null
        ? `Took task "${task.title}" out of folder "${task.folder ?? ''}"`
        : `Moved task "${task.title}" to folder "${folder}"`,
    detail: { title: task.title, folder, previous_folder: task.folder },
  })
}

/**
 * Renames a list folder of the workspace for every agent in it or in its folders, archived ones
 * too, with one audit entry. A rename that would nest a folder too deep is refused whole.
 */
export async function renameListFolder(workspaceId: string, from: string, to: string): Promise<FolderRenameResult> {
  const workspace = await requireWorkspace(workspaceId)
  const moves = (await listFolders.inWorkspace(workspace.id)).flatMap(({ id, folder }) => {
    const next = renamedFolder(folder, from, to)
    return next === null || next === folder ? [] : [{ id, folder: next }]
  })
  if (moves.some(({ folder }) => folderNames(folder).length > FOLDER_DEPTH)) {
    throw new HttpError(400, `Folders go ${String(FOLDER_DEPTH)} levels deep at most; ${from} holds folders`)
  }
  if (moves.length === 0) {
    return { moved: 0 }
  }
  await listFolders.move(moves)
  await audit.record({
    actor: 'user',
    kind: 'workspace.folder_renamed',
    subject_type: 'workspace',
    subject_id: workspace.id,
    summary: `Renamed folder "${from}" to "${to}" in workspace "${workspace.name}"`,
    detail: { workspace: workspace.name, folder: to, previous_folder: from, agents: moves.length },
  })
  return { moved: moves.length }
}
